import type { Logger } from "@logtape/logtape"
import { createRemoteJWKSet, errors, type JWTPayload, jwtVerify } from "jose"
import type { TokenVerifier } from "../types.ts"
import escapeLogText from "../utils/escapeLogText.ts"
import resolveNodeEnv from "../utils/resolveNodeEnv.ts"

/**
 * Options of {@link createKeycloakVerifier}.
 */
export type KeycloakVerifierOptions = {
    /**
     * The issuer of the realm's tokens, exactly as Keycloak writes it in their
     * `iss` claim: the realm URL, e.g.
     * `https://auth.example.com/realms/my-realm` (with the `/auth` context
     * path of older or prefixed deployments, e.g.
     * `https://example.com/auth/realms/my-realm`). An `https:` URL, or
     * `http:` outside production; without credentials, query, or fragment.
     * Trailing slashes are dropped.
     */
    issuer: string
    /**
     * The client ID registered in the realm, verified as the token's `aud`
     * claim, so tokens minted for other clients of the realm are rejected.
     */
    audience: string
    /**
     * The runtime environment: with `production`, an `http:` `issuer`
     * throws. Defaults to `NODE_ENV` when {@link createKeycloakVerifier} is
     * called, trimmed (`development` when unset or empty).
     */
    nodeEnv?: string
    /**
     * Logger for verification failures: failures to get or use the realm's
     * keys (an unreachable or broken JWKS endpoint) are logged at `warn`,
     * rejected tokens at `debug`. Tokens are never logged. Nothing is logged
     * when omitted.
     */
    logger?: Logger
}

/**
 * Seconds of clock skew allowed between this server and Keycloak when
 * checking the `exp`, `iat` and `nbf` claims.
 */
const CLOCK_TOLERANCE = 5

/**
 * The `jose` error codes that mean the token itself was rejected. Any other
 * failure (an unreachable JWKS endpoint, an error response, a broken key set)
 * is a problem of the server or of Keycloak.
 */
const TOKEN_ERRORS: ReadonlySet<string> = new Set([
    "ERR_JOSE_ALG_NOT_ALLOWED",
    "ERR_JOSE_NOT_SUPPORTED",
    "ERR_JWKS_NO_MATCHING_KEY",
    "ERR_JWS_INVALID",
    "ERR_JWS_SIGNATURE_VERIFICATION_FAILED",
    "ERR_JWT_CLAIM_VALIDATION_FAILED",
    "ERR_JWT_EXPIRED",
    "ERR_JWT_INVALID",
])

/** Describes a verification error for the log, with the cause of a failed fetch. */
function describe(error: unknown): string {
    const cause =
        error instanceof Error && error.cause instanceof Error
            ? ` (${error.cause.message})`
            : ""
    return escapeLogText(`${String(error)}${cause}`)
}

/**
 * Parses and checks the issuer URL of {@link KeycloakVerifierOptions}: an
 * `http:` or `https:` URL without credentials, query or fragment, which
 * the JWKS URL is built from, and `https:` in production, or whoever can
 * change the traffic to Keycloak could sign tokens of their own.
 *
 * @returns The normalized issuer (e.g. the host in lowercase), without
 *   trailing slashes.
 */
function parseIssuer(issuer: string, nodeEnv: string): string {
    const url = URL.parse(issuer)
    if (url?.protocol !== "http:" && url?.protocol !== "https:") {
        throw new Error(
            `The Keycloak issuer is not an http: or https: URL: ${issuer}`,
        )
    }
    if (url.username !== "" || url.password !== "") {
        // The message leaves the URL out, with its credentials.
        throw new Error(
            "The Keycloak issuer must not contain credentials (user:password@)",
        )
    }
    if (url.search !== "" || url.hash !== "") {
        throw new Error(
            `The Keycloak issuer must not contain a query or a fragment: ${issuer}`,
        )
    }
    if (url.protocol === "http:" && nodeEnv === "production") {
        throw new Error(
            `The Keycloak issuer must use https: with NODE_ENV=production, or the realm's signing keys are fetched without TLS: ${issuer}`,
        )
    }
    // Origin and path only: an empty query or fragment ("?", "#") stays in
    // href.
    return `${url.origin}${url.pathname}`.replace(/\/+$/, "")
}

/**
 * Creates a JWT token verifier backed by a Keycloak realm's JWKS endpoint,
 * `<issuer>/protocol/openid-connect/certs`.
 *
 * The realm's public keys (its JWKS) are fetched on the first verification
 * and cached; `jose` refetches them for a token signed with an unknown key,
 * at most once every 30 seconds, so key rotation needs no restart.
 *
 * The verifier gets the bearer token from the auth hook, verifies the JWT
 * signature against the realm's public keys, and validates the issuer and
 * audience claims, restricting the accepted signature algorithm
 * to `RS256`. It accepts access tokens only: the token must carry `exp` and
 * `iat`, and Keycloak's `typ` claim must be `Bearer`, so ID tokens
 * (`typ: "ID"`) and logout tokens (`typ: "Logout"`, without `exp`) of the
 * same realm and client are rejected. Time claims allow 5 seconds of clock
 * skew. Any verification failure returns `undefined` without throwing; with
 * a `logger`, failures to get or use the realm's keys are logged at
 * `warn` and rejected tokens at `debug`.
 *
 * @param options - The realm's `issuer`, the client ID as the `audience`,
 *   and the optional `nodeEnv` and `logger`; see
 *   {@link KeycloakVerifierOptions}.
 * @throws {Error} When `issuer` is not an `http:` or `https:` URL, holds
 *   credentials, a query, or a fragment, or is an `http:` URL while
 *   `nodeEnv` is `production`.
 * @returns An async {@link TokenVerifier} that returns the payload of the
 * bearer JWT (its claims, e.g. `sub`, `preferred_username` and
 * `realm_access`) when it is valid, `undefined` otherwise.
 */
export function createKeycloakVerifier({
    issuer: issuerUrl,
    audience,
    nodeEnv,
    logger,
}: KeycloakVerifierOptions): TokenVerifier {
    const issuer = parseIssuer(issuerUrl, resolveNodeEnv(nodeEnv))
    const JWKS = createRemoteJWKSet(
        new URL(`${issuer}/protocol/openid-connect/certs`),
    )

    return async function verifyToken(
        token: string,
    ): Promise<JWTPayload | undefined> {
        try {
            const { payload } = await jwtVerify(token, JWKS, {
                issuer,
                audience,
                algorithms: ["RS256"],
                requiredClaims: ["exp", "iat"],
                clockTolerance: CLOCK_TOLERANCE,
            })
            // Keycloak sets the JWT header typ to "JWT" for every token type;
            // the payload typ tells access tokens apart.
            if (payload["typ"] === "Bearer") {
                return payload
            }
            if (logger) {
                logger.debug`Bearer token rejected: its typ claim is ${escapeLogText(JSON.stringify(payload["typ"]) ?? "missing")}, not "Bearer"`
            }
            return undefined
        } catch (error) {
            if (!logger) {
                return undefined
            }
            if (
                error instanceof errors.JOSEError &&
                TOKEN_ERRORS.has(error.code)
            ) {
                logger.debug`Bearer token rejected: ${describe(error)}`
            } else {
                logger.warn`Bearer token not verified against the Keycloak keys of ${issuer}: ${describe(error)}`
            }
            return undefined
        }
    }
}
