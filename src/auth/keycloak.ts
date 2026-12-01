import { createRemoteJWKSet, jwtVerify } from "jose"
import type { KeycloakAuthConfig, TokenVerifier } from "../types.ts"

/**
 * Returns the URL of a Keycloak realm, `<url>/realms/<realm>`: the issuer of
 * its tokens and the base of its OpenID Connect endpoints. A trailing slash of
 * `config.url` is dropped, and its path (e.g. the `/auth` context path of
 * Keycloak deployments behind a path prefix) is kept.
 *
 * @param config - The Keycloak server URL and realm name.
 * @returns The realm URL, without a trailing slash.
 */
export function keycloakRealmUrl(
    config: Pick<KeycloakAuthConfig, "url" | "realm">,
): string {
    return `${config.url.replace(/\/$/, "")}/realms/${config.realm}`
}

/**
 * Creates a JWT token verifier backed by a Keycloak realm's JWKS endpoint.
 *
 * The realm's public keys (its JWKS) are fetched on the first verification
 * and cached; `jose` refetches them for a token signed with an unknown key,
 * so key rotation needs no restart.
 *
 * The verifier extracts the bearer token from the `Authorization` header,
 * verifies the JWT signature against the realm's public keys, and validates
 * the issuer and audience (`config.clientId`) claims, restricting the accepted
 * signature algorithm to `RS256`. It accepts access tokens only: the token
 * must carry `exp` and `iat`, and Keycloak's `typ` claim must be `Bearer`,
 * so ID tokens (`typ: "ID"`) and logout tokens (`typ: "Logout"`, without
 * `exp`) of the same realm and client are rejected. Any verification failure
 * returns `false` without throwing.
 *
 * @param config - Keycloak realm and client configuration.
 * @returns An async {@link TokenVerifier} that returns `true` if the bearer
 * JWT is valid, `false` otherwise.
 */
export function createKeycloakVerifier(
    config: KeycloakAuthConfig,
): TokenVerifier {
    const issuer = keycloakRealmUrl(config)
    const JWKS = createRemoteJWKSet(
        new URL(`${issuer}/protocol/openid-connect/certs`),
    )

    return async function verifyToken(
        authorizationHeader: string | undefined,
    ): Promise<boolean> {
        if (!authorizationHeader?.startsWith("Bearer ")) {
            return false
        }
        const token = authorizationHeader.slice(7)
        try {
            const { payload } = await jwtVerify(token, JWKS, {
                issuer,
                audience: config.clientId,
                algorithms: ["RS256"],
                requiredClaims: ["exp", "iat"],
            })
            // Keycloak sets the JWT header typ to "JWT" for every token type;
            // the payload typ tells access tokens apart.
            return payload["typ"] === "Bearer"
        } catch {
            return false
        }
    }
}
