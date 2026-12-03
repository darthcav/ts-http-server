import { isIP } from "node:net"
import { isKeycloakRealm, parseKeycloakUrl } from "./auth/keycloak.ts"
import type { KeycloakAuthConfig } from "./types.ts"
import omitUndefined from "./utils/omitUndefined.ts"

/**
 * Runtime configuration derived from the process environment by
 * {@link readConfig}.
 *
 * Optional fields are omitted when the corresponding environment variable
 * is unset or disabled.
 */
export type AppConfig = {
    /**
     * Picomatch glob patterns for routes requiring bearer-token authentication,
     * from `API_AUTH_PATHS`, split on the commas outside `{...}`. Omitted when
     * unset or empty.
     */
    authPaths?: readonly string[]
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
     * comma-separated allowlist of IP addresses and CIDR ranges. Omitted when
     * proxy trust is disabled (`false`, unset or empty).
     */
    trustProxy?: true | string
    /**
     * Explicit Swagger UI (`/docs`) toggle, from `ENABLE_DOCS` (`true` or
     * `false`, in lowercase). Omitted when unset or empty, leaving the
     * decision to `defaultPlugins` (off in production).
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
    warnings: readonly string[]
}

/** The environment variables {@link readConfig} reads. */
type Env = Readonly<Record<string, string | undefined>>

/** An entry of `API_AUTH_PATHS`, and whether its braces balance. */
type GlobEntry = { glob: string; balanced: boolean }

/**
 * Splits a comma-separated glob list on the commas outside `{...}`, so
 * picomatch brace lists such as `/{api,docs}/**` stay whole, then trims the
 * entries and drops the empty ones. Each entry tells whether its braces
 * balance.
 */
function splitGlobs(value: string): GlobEntry[] {
    const entries: GlobEntry[] = []
    let depth = 0
    let balanced = true
    let current = ""
    for (const ch of value) {
        if (ch === "," && depth === 0) {
            entries.push({ glob: current, balanced })
            current = ""
            balanced = true
            continue
        }
        current += ch
        if (ch === "{") {
            depth++
        } else if (ch === "}") {
            // A "}" that closes no brace unbalances its entry only.
            if (depth === 0) {
                balanced = false
            } else {
                depth--
            }
        }
    }
    entries.push({ glob: current, balanced: balanced && depth === 0 })
    return entries
        .map((entry) => ({ ...entry, glob: entry.glob.trim() }))
        .filter((entry) => entry.glob.length > 0)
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
    const entries = splitGlobs(value)
    for (const { glob, balanced } of entries) {
        // A glob matches route patterns when it starts with "/" or "**".
        if (!(glob.startsWith("/") || glob.startsWith("**")) || !balanced) {
            // Fail closed: a glob that never matches leaves its routes public.
            throw new Error(
                `API_AUTH_PATHS entry is not a route glob (it must start with "/" or "**" and balance its braces): ${glob}`,
            )
        }
    }
    return entries.length > 0 ? entries.map(({ glob }) => glob) : undefined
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
 * the `WWW-Authenticate` realm label. Warns when only some of them are set.
 *
 * @throws {Error} When `KEYCLOAK_URL` is not an `http:` or `https:` URL or
 *   holds credentials, a query, or a fragment, or when `KEYCLOAK_REALM` is
 *   `.` or `..` or holds a character that changes the URL structure (`/`,
 *   `\\`, `?`, `#`): the JWKS URL and the expected issuer are built from
 *   both. Also when `KEYCLOAK_URL` uses `http:` with `NODE_ENV=production`:
 *   the realm's signing keys would be fetched without TLS, so whoever can
 *   change that traffic could sign tokens of their own.
 */
function readKeycloak(
    env: Env,
    nodeEnv: string,
    warnings: string[],
): Pick<AppConfig, "keycloakAuth" | "authRealm"> {
    const url = env["KEYCLOAK_URL"]?.trim()
    const realm = env["KEYCLOAK_REALM"]?.trim()
    const clientId = env["KEYCLOAK_CLIENT_ID"]?.trim()

    if (url) {
        const { protocol } = parseKeycloakUrl(url, "KEYCLOAK_URL")
        if (protocol === "http:" && nodeEnv === "production") {
            throw new Error(
                `KEYCLOAK_URL must use https: with NODE_ENV=production, or the realm's signing keys are fetched without TLS: ${url}`,
            )
        }
    }
    if (realm && !isKeycloakRealm(realm)) {
        throw new Error(
            `KEYCLOAK_REALM must not be "." or "..", or contain "/", "\\", "?" or "#": ${realm}`,
        )
    }
    const missing = KEYCLOAK_VARIABLES.filter((name) => !env[name]?.trim())
    if (missing.length > 0 && missing.length < KEYCLOAK_VARIABLES.length) {
        warnings.push(
            `The Keycloak configuration is incomplete, so bearer tokens are not verified. Missing: ${missing.join(", ")}`,
        )
    }

    return omitUndefined({
        keycloakAuth:
            url && realm && clientId ? { url, realm, clientId } : undefined,
        authRealm: realm || undefined,
    })
}

/**
 * The decimal prefix length of a CIDR range, without leading zeros. `0` is
 * left out: Fastify rejects it, and `TRUST_PROXY=true` trusts every address.
 */
const CIDR_PREFIX = /^[1-9]\d{0,2}$/

/**
 * Returns the IP address as an integer of 32 (IPv4) or 128 (IPv6) bits.
 * `address` must pass `isIP()`, so an IPv6 address holds at most one `::`.
 */
function ipToBigInt(address: string, version: 4 | 6): bigint {
    if (version === 4) {
        return address
            .split(".")
            .reduce((value, octet) => (value << 8n) | BigInt(octet), 0n)
    }
    // An embedded IPv4 address (e.g. ::ffff:192.0.2.1) holds two groups.
    const groups = (part: string): bigint[] =>
        part === ""
            ? []
            : part.split(":").flatMap((group) => {
                  if (!group.includes(".")) {
                      return [BigInt(`0x${group}`)]
                  }
                  const ipv4 = ipToBigInt(group, 4)
                  return [ipv4 >> 16n, ipv4 & 0xffffn]
              })
    const [head = "", tail] = address.split("::")
    const first = groups(head)
    const last = tail === undefined ? [] : groups(tail)
    const zeros = Array<bigint>(8 - first.length - last.length).fill(0n)
    return [...first, ...zeros, ...last].reduce(
        (value, group) => (value << 16n) | group,
        0n,
    )
}

/**
 * Tells whether `entry` is an IP address (RFC 791 dotted decimal or RFC 4291
 * text, without a zone ID) or a CIDR range (RFC 4632, RFC 4291 section 2.3):
 * an address, `/`, and a decimal prefix length from 1 to 32 (IPv4) or 128
 * (IPv6), whose host bits are zero (`10.0.0.0/8`, not `10.0.0.1/8`).
 */
function isIpOrCidr(entry: string): boolean {
    const [address = "", prefix, ...rest] = entry.split("/")
    const version = isIP(address)
    if (version === 0 || address.includes("%") || rest.length > 0) {
        return false
    }
    if (prefix === undefined) {
        return true
    }
    const bits = version === 4 ? 32 : 128
    if (!CIDR_PREFIX.test(prefix) || Number(prefix) > bits) {
        return false
    }
    const hostMask = (1n << BigInt(bits - Number(prefix))) - 1n
    return (ipToBigInt(address, version === 4 ? 4 : 6) & hostMask) === 0n
}

/**
 * Reads `TRUST_PROXY`: `true`, an IP/CIDR allowlist with the entries
 * trimmed, or `undefined` when it is unset, empty or `false`.
 *
 * @throws {Error} When the value is not `true`, `false` (both in lowercase),
 *   or a comma-separated list of IP addresses and CIDR ranges (see
 *   {@link isIpOrCidr}). A hop count is rejected too: Fastify ignores a
 *   numeric `trustProxy`, since a hop count cannot validate the immediate
 *   peer.
 */
function readTrustProxy(env: Env): true | string | undefined {
    const value = env["TRUST_PROXY"]?.trim()
    if (!value || value === "false") {
        return undefined
    }
    if (value === "true") {
        return true
    }
    if (/^\d+$/.test(value)) {
        throw new Error(
            `TRUST_PROXY must not be a hop count, which cannot validate the immediate peer; use true or an IP/CIDR allowlist: ${value}`,
        )
    }
    const entries = value.split(",").map((entry) => entry.trim())
    const invalid = entries.find((entry) => !isIpOrCidr(entry))
    if (invalid !== undefined) {
        throw new Error(
            `TRUST_PROXY must be true, false, or a comma-separated list of IP addresses and CIDR ranges; "${invalid}" is none of them: ${value}`,
        )
    }
    return entries.join(",")
}

/**
 * Reads `ENABLE_DOCS`: `true`, `false`, or `undefined` when unset or empty.
 *
 * @throws {Error} When the value is neither `true` nor `false` (both in
 *   lowercase): ignoring it would leave the docs on or off against the
 *   caller's intent.
 */
function readDocs(env: Env): boolean | undefined {
    const value = env["ENABLE_DOCS"]?.trim()
    if (!value) {
        return undefined
    }
    if (value !== "true" && value !== "false") {
        throw new Error(`ENABLE_DOCS must be true or false: ${value}`)
    }
    return value === "true"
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
 * incomplete Keycloak configuration, and `API_AUTH_PATHS` without a complete
 * one (every protected route then answers 401).
 *
 * @param env - Environment variables to read, typically `process.env`.
 * @returns The parsed configuration.
 * @throws {Error} When an `API_AUTH_PATHS` entry does not start with `/`
 *   or `**`, or has unbalanced braces (it could never match a route, leaving
 *   it public); when `CONTAINER_EXPOSE_PORT` is not an integer from 1 to
 *   65535; when `KEYCLOAK_URL` is not an `http:` or `https:` URL, or holds
 *   credentials, a query, or a fragment, or uses `http:` with
 *   `NODE_ENV=production`; when `KEYCLOAK_REALM` is `.` or
 *   `..`, or contains `/`, `\\`, `?` or `#`; when `TRUST_PROXY` is not
 *   `true`, `false` (in lowercase), or a comma-separated list of IP
 *   addresses and CIDR ranges with a prefix length from 1 and zero host bits
 *   (a hop count included); or when `ENABLE_DOCS` is neither `true` nor
 *   `false` (in lowercase).
 */
export function readConfig(env: Env): AppConfig {
    const warnings: string[] = []
    const nodeEnv = env["NODE_ENV"]?.trim() || "development"
    const authPaths = readAuthPaths(env)
    const { keycloakAuth, authRealm } = readKeycloak(env, nodeEnv, warnings)
    const trustProxy = readTrustProxy(env)
    const docs = readDocs(env)
    if (authPaths && !keycloakAuth) {
        warnings.push(
            "API_AUTH_PATHS is set without a complete Keycloak configuration, so every protected route answers 401",
        )
    }

    return omitUndefined({
        authPaths,
        keycloakAuth,
        authRealm,
        trustProxy,
        docs,
        host: readHost(env),
        port: readPort(env),
        nodeEnv,
        warnings,
    })
}
