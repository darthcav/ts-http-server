import type { KeycloakAuthConfig } from "./types.ts"

/**
 * Runtime configuration derived from the process environment by
 * {@link readConfig}.
 *
 * Optional fields are omitted entirely (rather than set to `undefined`) when
 * the corresponding environment variable is unset or disabled, so they can be
 * spread into option objects under `exactOptionalPropertyTypes`.
 */
export type AppConfig = {
    /**
     * Picomatch glob patterns for routes requiring bearer-token authentication,
     * from `API_AUTH_PATHS`, split on the commas outside `{...}`. Omitted when
     * unset or empty.
     */
    authPaths?: string[]
    /**
     * Keycloak connection config, from `KEYCLOAK_URL`, `KEYCLOAK_REALM`, and
     * `KEYCLOAK_CLIENT_ID`. Omitted unless all three are present.
     */
    keycloakAuth?: KeycloakAuthConfig
    /**
     * Protection-space label for the `WWW-Authenticate` challenge, from
     * `KEYCLOAK_REALM`. Set whenever that variable is present, independently of
     * whether {@link AppConfig.keycloakAuth} is complete. Omitted when unset.
     */
    authRealm?: string
    /**
     * Fastify `trustProxy` value, from `TRUST_PROXY`: `true` or a
     * comma-separated IP/CIDR allowlist. Omitted when proxy trust is disabled
     * (`false`, unset, or a rejected hop count).
     */
    trustProxy?: boolean | string
    /**
     * Explicit Swagger UI (`/docs`) toggle, from `ENABLE_DOCS`. Omitted when
     * unset, leaving the decision to `defaultPlugins` (off in production).
     */
    docs?: boolean
    /**
     * Bind address, from `HOST`, trimmed. Defaults to `localhost`, also for an
     * empty value, which would otherwise bind every interface.
     */
    host: string
    /** Listen port, from `CONTAINER_EXPOSE_PORT`. Defaults to `8888`. */
    port: number
    /**
     * Human-readable warnings about rejected or ignored values, to be logged by
     * the caller. Empty when the environment is fully understood.
     */
    warnings: string[]
}

/** The environment variables {@link readConfig} reads. */
type Env = Readonly<Record<string, string | undefined>>

/**
 * Splits a comma-separated glob list on the commas outside `{...}`, so
 * picomatch brace lists such as `/{api,docs}/**` stay whole, then trims the
 * entries and drops the empty ones.
 */
function splitGlobs(value: string): string[] {
    const parts: string[] = []
    let depth = 0
    let current = ""
    for (const ch of value) {
        if (ch === "{") {
            depth++
        } else if (ch === "}" && depth > 0) {
            depth--
        }
        if (ch === "," && depth === 0) {
            parts.push(current)
            current = ""
        } else {
            current += ch
        }
    }
    parts.push(current)
    return parts.map((p) => p.trim()).filter((p) => p.length > 0)
}

/**
 * Tells whether a glob can match a route pattern: it starts with `/` or
 * `**`, and its braces are balanced.
 */
function isRouteGlob(glob: string): boolean {
    if (!glob.startsWith("/") && !glob.startsWith("**")) {
        return false
    }
    let depth = 0
    for (const ch of glob) {
        if (ch === "{") {
            depth++
        } else if (ch === "}" && --depth < 0) {
            return false
        }
    }
    return depth === 0
}

/**
 * Reads `API_AUTH_PATHS`: the globs, or `undefined` when it is unset or
 * holds no entry.
 *
 * @throws {Error} When an entry can never match a route.
 */
function readAuthPaths(env: Env): string[] | undefined {
    const value = env["API_AUTH_PATHS"]
    if (value === undefined) {
        return undefined
    }
    const authPaths = splitGlobs(value)
    for (const glob of authPaths) {
        if (!isRouteGlob(glob)) {
            // Fail closed: a glob that never matches leaves its routes public.
            throw new Error(
                `API_AUTH_PATHS entry is not a route glob (it must start with "/" or "**" and balance its braces): ${glob}`,
            )
        }
    }
    return authPaths.length > 0 ? authPaths : undefined
}

/**
 * Reads `KEYCLOAK_URL`, `KEYCLOAK_REALM`, and `KEYCLOAK_CLIENT_ID`: the
 * Keycloak configuration when all three are set, and the realm on its own as
 * the `WWW-Authenticate` realm label.
 */
function readKeycloak(env: Env): Pick<AppConfig, "keycloakAuth" | "authRealm"> {
    const url = env["KEYCLOAK_URL"]?.trim()
    const realm = env["KEYCLOAK_REALM"]?.trim()
    const clientId = env["KEYCLOAK_CLIENT_ID"]?.trim()
    return {
        ...(url && realm && clientId
            ? { keycloakAuth: { url, realm, clientId } }
            : {}),
        ...(realm ? { authRealm: realm } : {}),
    }
}

/**
 * Reads `TRUST_PROXY`: `true`, an IP/CIDR allowlist, or `undefined` when
 * proxy trust is disabled. A hop count is rejected with a warning: Fastify
 * ignores a numeric `trustProxy`, since a hop count cannot validate the
 * immediate peer.
 */
function readTrustProxy(
    env: Env,
    warnings: string[],
): boolean | string | undefined {
    const value = env["TRUST_PROXY"]?.trim()
    if (!value || value === "false") {
        return undefined
    }
    if (value === "true") {
        return true
    }
    if (/^\d+$/.test(value)) {
        warnings.push(
            `TRUST_PROXY hop counts are not supported; proxy trust stays disabled. Use an IP/CIDR allowlist instead. Received: ${value}`,
        )
        return undefined
    }
    return value
}

/** Reads `ENABLE_DOCS`: `true`, `false`, or `undefined` when unset. */
function readDocs(env: Env): boolean | undefined {
    const value = env["ENABLE_DOCS"]?.trim()
    return value === "true" ? true : value === "false" ? false : undefined
}

/**
 * Reads `HOST`, trimmed. An empty value means `localhost`, since Node would
 * listen on every interface for it.
 */
function readHost(env: Env): string {
    return env["HOST"]?.trim() || "localhost"
}

/** Reads `CONTAINER_EXPOSE_PORT`, defaulting to `8888`. */
function readPort(env: Env): number {
    return Number(env["CONTAINER_EXPOSE_PORT"]) || 8888
}

/**
 * Reads and validates the runtime environment variables used by the
 * application entry point (`src/start.ts`).
 *
 * Pure and side-effect free: it neither reads `process.env` itself nor logs.
 * Invalid values are reported through {@link AppConfig.warnings} so the caller
 * decides how to surface them, except a malformed `API_AUTH_PATHS` entry,
 * which throws: a glob that can never match would leave the routes it was
 * meant to protect public.
 *
 * @param env - Environment variables to read, typically `process.env`.
 * @returns The parsed configuration.
 * @throws {Error} When an `API_AUTH_PATHS` entry does not start with `/`
 *   or `**`, or has unbalanced braces.
 */
export function readConfig(env: Record<string, string | undefined>): AppConfig {
    const warnings: string[] = []
    const authPaths = readAuthPaths(env)
    const { keycloakAuth, authRealm } = readKeycloak(env)
    const trustProxy = readTrustProxy(env, warnings)
    const docs = readDocs(env)

    return {
        ...(authPaths ? { authPaths } : {}),
        ...(keycloakAuth ? { keycloakAuth } : {}),
        ...(authRealm ? { authRealm } : {}),
        ...(trustProxy !== undefined ? { trustProxy } : {}),
        ...(docs !== undefined ? { docs } : {}),
        host: readHost(env),
        port: readPort(env),
        warnings,
    }
}
