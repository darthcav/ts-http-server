import { isIP } from "node:net"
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
     * Listen port, from `PORT`: an integer from 1 to 65535.
     * Defaults to `8888` when unset or empty.
     */
    port: number
    /**
     * Runtime environment, from `NODE_ENV`, trimmed. Defaults to
     * `development` when unset or empty.
     */
    nodeEnv: string
    /**
     * Bearer-token authentication against an OpenID Connect provider, from
     * `OIDC_ISSUER`, `OIDC_AUDIENCE` and `AUTH_PATHS` (the `authPaths` of
     * `createServer()`, comma-separated), trimmed, without empty
     * `AUTH_PATHS` entries. Omitted when the three are unset or empty.
     */
    auth?: AuthConfig
}

/** The authentication settings of {@link AppConfig}. */
export type AuthConfig = {
    /** The provider's issuer, from `OIDC_ISSUER`. */
    issuer: string
    /** The identifier of this API at the provider, from `OIDC_AUDIENCE`. */
    audience: string
    /**
     * The `authPaths` of `createServer()`: the URL patterns of the routes
     * that require a token, from `AUTH_PATHS`.
     */
    authPaths: readonly string[]
}

/** The environment variables {@link readConfig} reads. */
type Env = Readonly<Record<string, string | undefined>>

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
 *
 * Hand-written on purpose: `node:net` has `isIP()` but no CIDR parser
 * (`BlockList.addSubnet()` accepts host bits and prefix 0), and Fastify's
 * `proxy-addr` also accepts the netmasks and aliases refused here.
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
 * Reads `PORT`, defaulting to `8888` when unset or empty.
 *
 * @throws {Error} When the value is not an integer from 1 to 65535, or when
 *   `CONTAINER_EXPOSE_PORT`, its name before 1.0.0, is set: the server would
 *   listen on another port than that stale setting says.
 */
function readPort(env: Env): number {
    if (env["CONTAINER_EXPOSE_PORT"]?.trim()) {
        throw new Error(
            "CONTAINER_EXPOSE_PORT is renamed PORT: set PORT instead",
        )
    }
    const value = env["PORT"]?.trim()
    if (!value) {
        return 8888
    }
    const port = Number(value)
    if (!/^\d+$/.test(value) || port < 1 || port > 65_535) {
        throw new Error(`PORT must be an integer from 1 to 65535: ${value}`)
    }
    return port
}

/**
 * Reads `OIDC_ISSUER`, `OIDC_AUDIENCE` and `AUTH_PATHS`, or `undefined`
 * when the three are unset or empty. The URL patterns of `AUTH_PATHS` are
 * checked by `createServer()`, the issuer by `createOidcVerifier()`.
 *
 * @throws {Error} When some of them are set and others are not: a
 *   provider without protected routes, or protected routes without a
 *   provider, is most likely a setting that was not filled in.
 */
function readAuth(env: Env): AuthConfig | undefined {
    const issuer = env["OIDC_ISSUER"]?.trim() ?? ""
    const audience = env["OIDC_AUDIENCE"]?.trim() ?? ""
    const authPaths = (env["AUTH_PATHS"] ?? "")
        .split(",")
        .map((path) => path.trim())
        .filter((path) => path !== "")
    const missing = [
        issuer === "" && "OIDC_ISSUER",
        audience === "" && "OIDC_AUDIENCE",
        authPaths.length === 0 && "AUTH_PATHS",
    ].filter((name) => name !== false)
    if (missing.length === 3) {
        return undefined
    }
    if (missing.length > 0) {
        throw new Error(
            `OIDC_ISSUER, OIDC_AUDIENCE and AUTH_PATHS are set together or not at all; missing: ${missing.join(", ")}`,
        )
    }
    return { issuer, audience, authPaths }
}

/**
 * Reads and validates the environment variables of the bundled server
 * (`npm start` and the container image), listed in the Configuration section
 * of the README: a server of your own can read the same ones. It does not
 * check the issuer or the `AUTH_PATHS` entries: `createOidcVerifier()` and
 * `createServer()` do.
 *
 * Pure and side-effect free: it neither reads `process.env` itself nor logs.
 * Values that would make the server listen or authenticate other than
 * intended throw, so the server fails closed at startup.
 *
 * @param env - Environment variables to read, typically `process.env`.
 * @returns The parsed configuration.
 * @throws {Error} When `PORT` is not an integer from 1 to 65535, or
 *   `CONTAINER_EXPOSE_PORT` (its name before 1.0.0) is set; when
 *   `TRUST_PROXY` is not `true`, `false` (in lowercase), or a
 *   comma-separated list of IP addresses and CIDR ranges with a prefix length
 *   from 1 and zero host bits (a hop count included); when `ENABLE_DOCS`
 *   is neither `true` nor `false` (in lowercase); or when only some of
 *   `OIDC_ISSUER`, `OIDC_AUDIENCE` and `AUTH_PATHS` are set.
 */
export function readConfig(
    env: Readonly<Record<string, string | undefined>>,
): AppConfig {
    return omitUndefined({
        trustProxy: readTrustProxy(env),
        docs: readDocs(env),
        host: readHost(env),
        port: readPort(env),
        nodeEnv: env["NODE_ENV"]?.trim() || "development",
        auth: readAuth(env),
    })
}
