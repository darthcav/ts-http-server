/**
 * An `Authorization` header with the `Bearer` scheme in any letter case
 * (RFC 9110 §11.1) and its token.
 */
const BEARER_CREDENTIALS = /^bearer +(\S+)$/i

/**
 * Returns the token of an `Authorization` header with the `Bearer` scheme,
 * in any letter case (RFC 9110 §11.1).
 *
 * Not re-exported from `src/index.ts`: the auth hook and the Keycloak
 * verifier read the header with it.
 *
 * @param authorization - The `Authorization` header value, if any.
 * @returns The token, or `undefined` when the header is missing, has another
 *   scheme, or does not carry one token.
 */
export default function bearerToken(
    authorization: string | undefined,
): string | undefined {
    return BEARER_CREDENTIALS.exec(authorization ?? "")?.[1]
}
