import type { Logger } from "@logtape/logtape"
import { createRemoteJWKSet, errors, type JWTPayload, jwtVerify } from "jose"
import escapeLogText from "../escapeLogText.ts"
import type { KeycloakAuthConfig, TokenVerifier } from "../types.ts"
import bearerToken from "./bearerToken.ts"

/**
 * Options of {@link createKeycloakVerifier}.
 */
export type KeycloakVerifierOptions = {
    /**
     * Logger for verification failures: failures to get or use the realm's
     * keys (an unreachable or broken JWKS endpoint) are logged at `warn`,
     * rejected tokens at `debug`. Tokens are never logged. Nothing is logged
     * when omitted.
     */
    logger?: Logger | undefined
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
 * Tells whether `realm` can name a Keycloak realm in a URL path: it holds no
 * `/`, `\\`, `?` or `#`, which would change the realm URL (e.g.
 * `../master`).
 *
 * Not re-exported from `src/index.ts`: `readConfig()` checks
 * `KEYCLOAK_REALM` with it.
 *
 * @param realm - The realm name.
 * @returns Whether the realm name is safe in a URL path.
 */
export function isKeycloakRealm(realm: string): boolean {
    return !/[/\\?#]/.test(realm)
}

/**
 * Returns the URL of a Keycloak realm, `<url>/realms/<realm>`: the issuer of
 * its tokens and the base of its OpenID Connect endpoints. The trailing slashes
 * of `config.url` are dropped, and its path (e.g. the `/auth` context path of
 * Keycloak deployments behind a path prefix) is kept.
 *
 * @param config - The Keycloak server URL and realm name.
 * @returns The realm URL, without a trailing slash.
 * @throws {Error} When the realm holds `/`, `\\`, `?` or `#`.
 */
export function keycloakRealmUrl(
    config: Pick<KeycloakAuthConfig, "url" | "realm">,
): string {
    if (!isKeycloakRealm(config.realm)) {
        throw new Error(
            `The Keycloak realm must not contain "/", "\\", "?" or "#": ${config.realm}`,
        )
    }
    return `${config.url.replace(/\/+$/, "")}/realms/${config.realm}`
}

/**
 * Creates a JWT token verifier backed by a Keycloak realm's JWKS endpoint.
 *
 * The realm's public keys (its JWKS) are fetched on the first verification
 * and cached; `jose` refetches them for a token signed with an unknown key,
 * at most once every 30 seconds, so key rotation needs no restart.
 *
 * The verifier extracts the bearer token from the `Authorization` header
 * (the `Bearer` scheme in any letter case), verifies the JWT signature
 * against the realm's public keys, and validates the issuer and audience
 * (`config.clientId`) claims, restricting the accepted signature algorithm
 * to `RS256`. It accepts access tokens only: the token must carry `exp` and
 * `iat`, and Keycloak's `typ` claim must be `Bearer`, so ID tokens
 * (`typ: "ID"`) and logout tokens (`typ: "Logout"`, without `exp`) of the
 * same realm and client are rejected. Time claims allow 5 seconds of clock
 * skew. Any verification failure returns `undefined` without throwing; with
 * `options.logger`, failures to get or use the realm's keys are logged at
 * `warn` and rejected tokens at `debug`.
 *
 * @param config - Keycloak realm and client configuration.
 * @param options - Optional logger for verification failures.
 * @throws {Error} When `config.realm` holds `/`, `\\`, `?` or `#`.
 * @returns An async {@link TokenVerifier} that returns the payload of the
 * bearer JWT (its claims, e.g. `sub`, `preferred_username` and
 * `realm_access`) when it is valid, `undefined` otherwise.
 */
export function createKeycloakVerifier(
    config: KeycloakAuthConfig,
    options: KeycloakVerifierOptions = {},
): TokenVerifier {
    const { logger } = options
    const issuer = keycloakRealmUrl(config)
    const JWKS = createRemoteJWKSet(
        new URL(`${issuer}/protocol/openid-connect/certs`),
    )

    return async function verifyToken(
        authorizationHeader: string | undefined,
    ): Promise<JWTPayload | undefined> {
        const token = bearerToken(authorizationHeader)
        if (token === undefined) {
            return undefined
        }
        try {
            const { payload } = await jwtVerify(token, JWKS, {
                issuer,
                audience: config.clientId,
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
