import type { Logger } from "@logtape/logtape"
import {
    createRemoteJWKSet,
    customFetch,
    errors,
    type JWTPayload,
    type JWTVerifyGetKey,
    jwtVerify,
} from "jose"
import type { TokenVerifier } from "../types.ts"
import escapeLogText from "../utils/escapeLogText.ts"
import resolveNodeEnv from "../utils/resolveNodeEnv.ts"

/**
 * Options of {@link createOidcVerifier}.
 */
export type OidcVerifierOptions = {
    /**
     * The issuer of the tokens, exactly as the provider writes it in their
     * `iss` claim and in its discovery document, e.g.
     * `https://auth.example.com/realms/my-realm` (Keycloak),
     * `https://my-tenant.eu.auth0.com/` (Auth0, with its trailing slash) or
     * `https://login.microsoftonline.com/<tenant-id>/v2.0` (Microsoft Entra ID).
     * An `https:` URL, or `http:` outside production; without credentials,
     * query, or fragment. It is compared as given.
     */
    issuer: string
    /**
     * The identifier of this API at the provider, verified as the token's
     * `aud` claim, so tokens minted for other clients or APIs are rejected
     * (Keycloak: the client ID, with an audience mapper; Auth0: the API
     * identifier; Entra ID: the client ID of the API).
     */
    audience: string
    /**
     * The runtime environment: with `production`, an `http:` `issuer`
     * throws. Defaults to `NODE_ENV` when {@link createOidcVerifier} is
     * called, trimmed (`development` when unset or empty).
     */
    nodeEnv?: string
    /**
     * Logger for verification failures: failures to get or use the
     * provider's keys (an unreachable or broken discovery or JWKS endpoint)
     * are logged at `warn`, rejected tokens at `debug`. Tokens are never
     * logged. Nothing is logged when omitted.
     */
    logger?: Logger
}

/**
 * Seconds of clock skew allowed between this server and the provider when
 * checking the `exp`, `iat` and `nbf` claims.
 */
const CLOCK_TOLERANCE = 5

/**
 * The accepted signature algorithms: the asymmetric ones, whose public keys
 * the provider publishes. `HS*` (a shared secret) and `none` are refused.
 */
const ALGORITHMS = [
    "RS256",
    "RS384",
    "RS512",
    "PS256",
    "PS384",
    "PS512",
    "ES256",
    "ES384",
    "ES512",
    "EdDSA",
    "Ed25519",
]

/**
 * The JWT header `typ` values of access tokens, in lowercase without the
 * `application/` prefix: `at+jwt` (RFC 9068) and `jwt`. Other types
 * (`logout+jwt`, `secevent+jwt`, `dpop+jwt`, …) are refused.
 */
const ACCESS_TOKEN_TYPES: ReadonlySet<string> = new Set(["jwt", "at+jwt"])

/** Milliseconds a request for the discovery document may take. */
const DISCOVERY_TIMEOUT = 5_000

/**
 * Milliseconds after a failure to get the provider's keys (discovery
 * document or key set) during which the provider is not asked again, so
 * an unreachable provider is not asked for every request: the tokens that
 * the cached keys cannot verify are rejected meanwhile.
 */
const RETRY_DELAY = 10_000

/**
 * The `jose` error codes that mean the token itself was rejected. Any other
 * failure (an unreachable endpoint, an error response, a broken key set)
 * is a problem of the server or of the provider.
 */
const TOKEN_ERRORS: ReadonlySet<string> = new Set([
    "ERR_JOSE_ALG_NOT_ALLOWED",
    "ERR_JOSE_NOT_SUPPORTED",
    "ERR_JWKS_MULTIPLE_MATCHING_KEYS",
    "ERR_JWKS_NO_MATCHING_KEY",
    "ERR_JWS_INVALID",
    "ERR_JWS_SIGNATURE_VERIFICATION_FAILED",
    "ERR_JWT_CLAIM_VALIDATION_FAILED",
    "ERR_JWT_EXPIRED",
    "ERR_JWT_INVALID",
])

/** Whether `jose` threw the error because of the token itself. */
function isTokenError(error: unknown): boolean {
    return error instanceof errors.JOSEError && TOKEN_ERRORS.has(error.code)
}

/** Describes a verification error for the log, with the cause of a failed fetch. */
function describe(error: unknown): string {
    const cause =
        error instanceof Error && error.cause instanceof Error
            ? ` (${error.cause.message})`
            : ""
    return escapeLogText(`${String(error)}${cause}`)
}

/**
 * Checks the issuer of {@link OidcVerifierOptions}: an `http:` or `https:`
 * URL without credentials, query or fragment, which the discovery URL is
 * built from, and `https:` in production, or whoever can change the
 * traffic to the provider could sign tokens of their own.
 *
 * @returns The parsed issuer.
 */
function parseIssuer(issuer: string, nodeEnv: string): URL {
    const url = URL.parse(issuer)
    if (url?.protocol !== "http:" && url?.protocol !== "https:") {
        throw new Error(
            `The OIDC issuer is not an http: or https: URL: ${issuer}`,
        )
    }
    if (url.username !== "" || url.password !== "") {
        // The message leaves the URL out, with its credentials.
        throw new Error(
            "The OIDC issuer must not contain credentials (user:password@)",
        )
    }
    // The string, not url.search and url.hash: an empty query or fragment
    // ("?", "#") is part of the issuer too.
    if (issuer.includes("?") || issuer.includes("#")) {
        throw new Error(
            `The OIDC issuer must not contain a query or a fragment: ${issuer}`,
        )
    }
    if (url.protocol === "http:" && nodeEnv === "production") {
        throw new Error(
            `The OIDC issuer must use https: with NODE_ENV=production, or the provider's signing keys are fetched without TLS: ${issuer}`,
        )
    }
    return url
}

/**
 * Reads the provider's discovery document
 * (`<issuer>/.well-known/openid-configuration`, OpenID Connect Discovery
 * 1.0) and returns its key set (`jwks_uri`).
 *
 * @throws {Error} When the request fails or answers an error, when the
 *   document names another issuer, or when its `jwks_uri` is neither an
 *   `https:` URL nor a URL of the issuer's scheme.
 */
async function discoverKeys(
    issuer: string,
    issuerUrl: URL,
    fetchFromProvider: (url: string, init: RequestInit) => Promise<Response>,
): Promise<JWTVerifyGetKey> {
    const url = `${issuer.replace(/\/+$/, "")}/.well-known/openid-configuration`
    // No redirects: the document must answer at this URL.
    const response = await fetchFromProvider(url, {
        headers: { accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(DISCOVERY_TIMEOUT),
    })
    if (!response.ok) {
        throw new Error(`${url} answered ${response.status}`)
    }
    const metadata: unknown = await response.json()
    const document =
        typeof metadata === "object" && metadata !== null ? metadata : {}
    const published = "issuer" in document ? document.issuer : undefined
    if (published !== issuer) {
        throw new Error(
            `${url} names another issuer: ${JSON.stringify(published) ?? "none"}`,
        )
    }
    const jwksUri = "jwks_uri" in document ? document.jwks_uri : undefined
    const jwksUrl = typeof jwksUri === "string" ? URL.parse(jwksUri) : null
    // An https: issuer must not send the keys over plain http:.
    if (
        jwksUrl === null ||
        (jwksUrl.protocol !== "https:" &&
            jwksUrl.protocol !== issuerUrl.protocol)
    ) {
        throw new Error(
            `${url} has no jwks_uri of the https: scheme or the issuer's: ${JSON.stringify(jwksUri) ?? "none"}`,
        )
    }
    return createRemoteJWKSet(jwksUrl, { [customFetch]: fetchFromProvider })
}

/**
 * Creates a JWT access token verifier for an OpenID Connect provider
 * (Keycloak, Auth0, Microsoft Entra ID, Okta, Zitadel, Authentik, …),
 * which finds the provider's public keys through its discovery document,
 * `<issuer>/.well-known/openid-configuration`.
 *
 * The discovery document is read on the first verification, and must name
 * the same `issuer`. The keys (its `jwks_uri`) are fetched then and cached
 * for 10 minutes; `jose` refetches them for a token signed with an unknown
 * key, at most once every 30 seconds, so key rotation needs no restart.
 * After a failure to get the document or the keys, the provider is not
 * asked again for 10 seconds, and the tokens that the cached keys cannot
 * verify are rejected meanwhile.
 *
 * The verifier gets the bearer token from the auth hook, verifies the JWT
 * signature with an asymmetric algorithm (`RS*`, `PS*`, `ES*`, `EdDSA`,
 * `Ed25519`), and validates the issuer and audience claims. It accepts
 * access tokens only, as far as their type shows: the token must carry `exp` and `iat`,
 * its JWT header `typ`, when present, must be `at+jwt` (RFC 9068) or
 * `JWT`, and its `typ` claim, when present, must be `Bearer` (Keycloak
 * sets it on every token: `ID` on ID tokens). An ID token of a provider
 * that marks neither is accepted when its audience, the client ID, is
 * `audience`: use the identifier of the API as the audience where the
 * provider has one. Time claims allow 5 seconds of clock skew. Any
 * verification failure returns `undefined` without throwing; with a
 * `logger`, failures to get or use the provider's keys are logged at
 * `warn` and rejected tokens at `debug`.
 *
 * Tokens that are not JWTs (the opaque access tokens of some providers)
 * cannot be verified this way: they are rejected.
 *
 * @param options - The provider's `issuer`, this API's `audience`, and the
 *   optional `nodeEnv` and `logger`; see {@link OidcVerifierOptions}.
 * @throws {Error} When `issuer` is not an `http:` or `https:` URL, holds
 *   credentials, a query, or a fragment, or is an `http:` URL while
 *   `nodeEnv` is `production`.
 * @returns An async {@link TokenVerifier} that returns the payload of the
 * bearer JWT (its claims, e.g. `sub` and `scope`) when it is valid,
 * `undefined` otherwise.
 */
export function createOidcVerifier({
    issuer,
    audience,
    nodeEnv,
    logger,
}: OidcVerifierOptions): TokenVerifier {
    const issuerUrl = parseIssuer(issuer, resolveNodeEnv(nodeEnv))

    let keys: Promise<JWTVerifyGetKey> | undefined
    let retryAt = 0
    // Every request to the provider goes through it: none until retryAt.
    function fetchFromProvider(
        url: string,
        init: RequestInit,
    ): Promise<Response> {
        if (Date.now() < retryAt) {
            return Promise.reject(
                new Error(
                    `${url} is not asked until ${new Date(retryAt).toISOString()}, after a failure`,
                ),
            )
        }
        return fetch(url, init)
    }
    // Shared by concurrent requests; dropped when it fails, so a later
    // request reads the discovery document again.
    function keySet(): Promise<JWTVerifyGetKey> {
        if (keys === undefined) {
            keys = discoverKeys(issuer, issuerUrl, fetchFromProvider)
            keys.catch(() => {
                keys = undefined
            })
        }
        return keys
    }
    const getKey: JWTVerifyGetKey = async (header, token) => {
        try {
            return await (await keySet())(header, token)
        } catch (error) {
            // Not while waiting already, or each request would put the
            // retry off.
            if (!isTokenError(error) && Date.now() >= retryAt) {
                retryAt = Date.now() + RETRY_DELAY
            }
            throw error
        }
    }

    /** Logs why a verified token is refused, and refuses it. */
    function refuse(reason: string): undefined {
        if (logger) {
            logger.debug`Bearer token rejected: ${reason}`
        }
        return undefined
    }

    return async function verifyToken(
        token: string,
    ): Promise<JWTPayload | undefined> {
        try {
            const { payload, protectedHeader } = await jwtVerify(
                token,
                getKey,
                {
                    issuer,
                    audience,
                    algorithms: ALGORITHMS,
                    requiredClaims: ["exp", "iat"],
                    clockTolerance: CLOCK_TOLERANCE,
                },
            )
            const type = protectedHeader.typ
                ?.toLowerCase()
                .replace(/^application\//, "")
            if (type !== undefined && !ACCESS_TOKEN_TYPES.has(type)) {
                return refuse(
                    `its typ header is ${escapeLogText(JSON.stringify(protectedHeader.typ))}, not at+jwt or JWT`,
                )
            }
            if (payload["typ"] !== undefined && payload["typ"] !== "Bearer") {
                return refuse(
                    `its typ claim is ${escapeLogText(JSON.stringify(payload["typ"]))}, not "Bearer"`,
                )
            }
            return payload
        } catch (error) {
            if (!logger) {
                return undefined
            }
            if (isTokenError(error)) {
                logger.debug`Bearer token rejected: ${describe(error)}`
            } else {
                logger.warn`Bearer token not verified against the keys of ${issuer}: ${describe(error)}`
            }
            return undefined
        }
    }
}
