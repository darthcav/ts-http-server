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

    const authPathsEnv = env["API_AUTH_PATHS"]
    const authPaths =
        authPathsEnv === undefined ? undefined : splitGlobs(authPathsEnv)
    for (const glob of authPaths ?? []) {
        if (!isRouteGlob(glob)) {
            // Fail closed: a glob that never matches leaves its routes public.
            throw new Error(
                `API_AUTH_PATHS entry is not a route glob (it must start with "/" or "**" and balance its braces): ${glob}`,
            )
        }
    }

    const keycloakUrl = env["KEYCLOAK_URL"]?.trim()
    const keycloakRealm = env["KEYCLOAK_REALM"]?.trim()
    const keycloakClientId = env["KEYCLOAK_CLIENT_ID"]?.trim()
    const keycloakAuth: KeycloakAuthConfig | undefined =
        keycloakUrl && keycloakRealm && keycloakClientId
            ? {
                  url: keycloakUrl,
                  realm: keycloakRealm,
                  clientId: keycloakClientId,
              }
            : undefined

    // Hop counts are rejected: Fastify ignores a numeric `trustProxy`, since a
    // hop count cannot validate the immediate peer.
    const trustProxyEnv = env["TRUST_PROXY"]?.trim()
    let trustProxy: boolean | string | undefined
    if (!trustProxyEnv || trustProxyEnv === "false") {
        trustProxy = undefined
    } else if (trustProxyEnv === "true") {
        trustProxy = true
    } else if (/^\d+$/.test(trustProxyEnv)) {
        warnings.push(
            `TRUST_PROXY hop counts are not supported; proxy trust stays disabled. Use an IP/CIDR allowlist instead. Received: ${trustProxyEnv}`,
        )
        trustProxy = undefined
    } else {
        trustProxy = trustProxyEnv
    }

    const enableDocsEnv = env["ENABLE_DOCS"]?.trim()
    const docs: boolean | undefined =
        enableDocsEnv === "true"
            ? true
            : enableDocsEnv === "false"
              ? false
              : undefined

    return {
        ...(authPaths?.length ? { authPaths } : {}),
        ...(keycloakAuth ? { keycloakAuth } : {}),
        ...(keycloakRealm ? { authRealm: keycloakRealm } : {}),
        ...(trustProxy !== undefined ? { trustProxy } : {}),
        ...(docs !== undefined ? { docs } : {}),
        host: env["HOST"]?.trim() || "localhost",
        port: Number(env["CONTAINER_EXPOSE_PORT"]) || 8888,
        warnings,
    }
}
