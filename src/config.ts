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
     * Explicit Swagger UI (`/docs`) toggle, from `ENABLE_DOCS` (`true` or
     * `false`, in any letter case). Omitted when unset or not recognized,
     * leaving the decision to `defaultPlugins` (off in production).
     */
    docs?: boolean
    /**
     * Bind address, from `HOST`, trimmed. Defaults to `localhost`, also for an
     * empty value, which would otherwise bind every interface.
     */
    host: string
    /**
     * Listen port, from `CONTAINER_EXPOSE_PORT`: an integer from 1 to 65535.
     * Defaults to `8888` when unset or empty.
     */
    port: number
    /**
     * Runtime environment, from `NODE_ENV`, trimmed. Defaults to
     * `development` when unset or empty.
     */
    nodeEnv: string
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

/** The Keycloak variables, in the order the warnings name them. */
const KEYCLOAK_VARIABLES = [
    "KEYCLOAK_URL",
    "KEYCLOAK_REALM",
    "KEYCLOAK_CLIENT_ID",
] as const

/**
 * Reads `KEYCLOAK_URL`, `KEYCLOAK_REALM`, and `KEYCLOAK_CLIENT_ID`: the
 * Keycloak configuration when all three are set, and the realm on its own as
 * the `WWW-Authenticate` realm label. Warns when only some of them are set,
 * and when the URL uses `http:` in production.
 *
 * @throws {Error} When `KEYCLOAK_URL` is not an `http:` or `https:` URL,
 *   or `KEYCLOAK_REALM` holds a character that changes the URL structure
 *   (`/`, `\\`, `?`, `#`): the JWKS URL and the expected issuer are built
 *   from both.
 */
function readKeycloak(
    env: Env,
    warnings: string[],
): Pick<AppConfig, "keycloakAuth" | "authRealm"> {
    const url = env["KEYCLOAK_URL"]?.trim()
    const realm = env["KEYCLOAK_REALM"]?.trim()
    const clientId = env["KEYCLOAK_CLIENT_ID"]?.trim()

    if (url) {
        const protocol = URL.parse(url)?.protocol
        if (protocol !== "http:" && protocol !== "https:") {
            throw new Error(
                `KEYCLOAK_URL is not an http: or https: URL: ${url}`,
            )
        }
        if (protocol === "http:" && env["NODE_ENV"] === "production") {
            warnings.push(
                `KEYCLOAK_URL uses http: with NODE_ENV=production, so the realm's signing keys are fetched without TLS: ${url}`,
            )
        }
    }
    if (realm && /[/\\?#]/.test(realm)) {
        throw new Error(
            `KEYCLOAK_REALM must not contain "/", "\\", "?" or "#": ${realm}`,
        )
    }
    const missing = KEYCLOAK_VARIABLES.filter((name) => !env[name]?.trim())
    if (missing.length > 0 && missing.length < KEYCLOAK_VARIABLES.length) {
        warnings.push(
            `The Keycloak configuration is incomplete, so bearer tokens are not verified. Missing: ${missing.join(", ")}`,
        )
    }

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

/**
 * Reads `ENABLE_DOCS`, in any letter case: `true`, `false`, or `undefined`
 * when unset or empty. Any other value is ignored with a warning.
 */
function readDocs(env: Env, warnings: string[]): boolean | undefined {
    const value = env["ENABLE_DOCS"]?.trim()
    if (!value) {
        return undefined
    }
    switch (value.toLowerCase()) {
        case "true":
            return true
        case "false":
            return false
        default:
            warnings.push(
                `ENABLE_DOCS must be true or false; it is ignored. Received: ${value}`,
            )
            return undefined
    }
}

/**
 * Reads `HOST`, trimmed. An empty value means `localhost`, since Node would
 * listen on every interface for it.
 */
function readHost(env: Env): string {
    return env["HOST"]?.trim() || "localhost"
}

/**
 * Reads `CONTAINER_EXPOSE_PORT`, defaulting to `8888` when unset or empty.
 *
 * @throws {Error} When the value is not an integer from 1 to 65535.
 */
function readPort(env: Env): number {
    const value = env["CONTAINER_EXPOSE_PORT"]?.trim()
    if (!value) {
        return 8888
    }
    const port = Number(value)
    if (!/^\d+$/.test(value) || port < 1 || port > 65_535) {
        throw new Error(
            `CONTAINER_EXPOSE_PORT must be an integer from 1 to 65535: ${value}`,
        )
    }
    return port
}

/**
 * Reads and validates the runtime environment variables used by the
 * application entry point (`src/start.ts`).
 *
 * Pure and side-effect free: it neither reads `process.env` itself nor logs.
 * Values that would make the server listen or verify tokens other than
 * intended throw, so the server fails closed at startup. Other doubtful values
 * are reported through {@link AppConfig.warnings}, for the caller to log: an
 * `ENABLE_DOCS` other than `true`/`false`, a `TRUST_PROXY` hop count, an
 * incomplete Keycloak configuration, `API_AUTH_PATHS` without a complete one
 * (every protected route then answers 401), and an `http:` `KEYCLOAK_URL`
 * when `NODE_ENV` is `production`.
 *
 * @param env - Environment variables to read, typically `process.env`.
 * @returns The parsed configuration.
 * @throws {Error} When an `API_AUTH_PATHS` entry does not start with `/`
 *   or `**`, or has unbalanced braces (it could never match a route, leaving
 *   it public); when `CONTAINER_EXPOSE_PORT` is not an integer from 1 to
 *   65535; when `KEYCLOAK_URL` is not an `http:` or `https:` URL; or when
 *   `KEYCLOAK_REALM` contains `/`, `\\`, `?` or `#`.
 */
export function readConfig(env: Record<string, string | undefined>): AppConfig {
    const warnings: string[] = []
    const authPaths = readAuthPaths(env)
    const { keycloakAuth, authRealm } = readKeycloak(env, warnings)
    const trustProxy = readTrustProxy(env, warnings)
    const docs = readDocs(env, warnings)
    if (authPaths && !keycloakAuth) {
        warnings.push(
            "API_AUTH_PATHS is set without a complete Keycloak configuration, so every protected route answers 401",
        )
    }

    return {
        ...(authPaths ? { authPaths } : {}),
        ...(keycloakAuth ? { keycloakAuth } : {}),
        ...(authRealm ? { authRealm } : {}),
        ...(trustProxy !== undefined ? { trustProxy } : {}),
        ...(docs !== undefined ? { docs } : {}),
        host: readHost(env),
        port: readPort(env),
        nodeEnv: env["NODE_ENV"]?.trim() || "development",
        warnings,
    }
}
