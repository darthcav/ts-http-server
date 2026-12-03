import { type Boom, unauthorized } from "@hapi/boom"
import type { FastifyReply, FastifyRequest } from "fastify"
import type { TokenVerifier } from "../types.ts"

/**
 * The message of the `401` response to a request on a protected route
 * without a valid bearer token.
 *
 * Not re-exported from `src/index.ts`: `defaultPlugins()` documents the
 * response with it.
 */
export const UNAUTHORIZED_MESSAGE = "Missing or invalid bearer token"

/**
 * An `Authorization` header with the `Bearer` scheme in any letter case
 * (RFC 9110 §11.1) and its token.
 */
const BEARER_CREDENTIALS = /^bearer +(\S+)$/i

/**
 * Returns a Boom 401 error with the RFC 6750 challenge of the auth hook:
 * `Bearer` without a token, `Bearer error="invalid_token"` for a rejected
 * one.
 */
function challenge(invalidToken: boolean): Boom {
    const error = unauthorized(UNAUTHORIZED_MESSAGE)
    error.output.headers["WWW-Authenticate"] = invalidToken
        ? 'Bearer error="invalid_token"'
        : "Bearer"
    return error
}

/**
 * Creates a Fastify hook enforcing bearer-token authentication on the
 * routes whose `config.auth` is truthy, e.g.
 * `{ method: "GET", url: "/api/me", config: { auth: true }, handler }`.
 * {@link createServer} registers it globally as an `onRequest` hook when
 * it gets a `verifyToken`, so a request is rejected before its body is
 * read, decompressed, or validated; register it as `onRequest` too when
 * adding it yourself.
 *
 * Requests that match no route get their 404 without a token check. On a
 * protected route, it reads the token of the `Authorization: Bearer <token>`
 * header (the scheme in any letter case), passes it to `verifyToken` and
 * stores the claims it returns as `request.tokenClaims`. It throws a Boom
 * 401 with an RFC 6750 challenge: `WWW-Authenticate: Bearer` when the
 * request has no bearer token (`verifyToken` is not called), and
 * `Bearer error="invalid_token"` when `verifyToken` returns anything but
 * an object (`undefined`, or `true` from a JavaScript verifier).
 *
 * @param verifyToken - Verifies the bearer token of each request to a
 *   protected route, e.g. {@link createKeycloakVerifier}.
 * @returns An async Fastify `onRequest` (or `preHandler`) hook that
 *   enforces bearer-token authentication on the routes whose `config.auth`
 *   is set.
 */
export function createAuthHook(
    verifyToken: TokenVerifier,
): (request: FastifyRequest, reply: FastifyReply) => Promise<void> {
    return async function authHook(
        request: FastifyRequest,
        _reply: FastifyReply,
    ): Promise<void> {
        if (!request.routeOptions.config.auth) {
            return
        }
        const token = BEARER_CREDENTIALS.exec(
            request.headers.authorization ?? "",
        )?.[1]
        if (token === undefined) {
            // RFC 6750 §3.1: no error code when the request carries no
            // bearer token at all.
            throw challenge(false)
        }
        const claims = await verifyToken(token)
        // Fail closed: only an object of claims lets the request through,
        // whatever a JavaScript verifier returns (e.g. `true` or `null`).
        if (typeof claims !== "object" || claims === null) {
            throw challenge(true)
        }
        request.tokenClaims = claims
    }
}
