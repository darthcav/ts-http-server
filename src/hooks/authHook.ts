import { unauthorized } from "@hapi/boom"
import type { FastifyReply, FastifyRequest } from "fastify"
import picomatch from "picomatch"
import bearerToken from "../auth/bearerToken.ts"
import quotedString from "../quotedString.ts"
import type { AuthOptions } from "../types.ts"

/**
 * The message of the `401` response to a request on a protected route
 * without a valid bearer token.
 *
 * Not re-exported from `src/index.ts`: `defaultPlugins()` documents the
 * response with it.
 */
export const UNAUTHORIZED_MESSAGE = "Missing or invalid bearer token"

/**
 * Tells whether `value` can be sent in an HTTP header: tabs, visible ASCII,
 * spaces, and the Latin-1 range above U+007F.
 */
function isHeaderText(value: string): boolean {
    return /^[\t\x20-\x7e\x80-\xff]*$/.test(value)
}

/**
 * Returns a function telling whether a route pattern (e.g. `/api/users/:id`)
 * matches one of the `paths` globs, as {@link createAuthHook}
 * tests it. Wildcards also match segments that start with a dot.
 *
 * Not re-exported from `src/index.ts`: `defaultPlugins()` uses it to mark
 * the protected operations of the OpenAPI document.
 */
export function matchAuthPaths(
    paths: readonly string[],
): (url: string) => boolean {
    // Route patterns are URLs, not file names: a segment starting with "."
    // (e.g. /api/.well-known/x) must match "*" and "**" like any other.
    return picomatch([...paths], { dot: true })
}

/**
 * Creates a Fastify hook enforcing bearer-token authentication on the
 * routes whose URL pattern matches one of the `paths` glob patterns.
 * {@link createServer} registers it globally as an `onRequest` hook when
 * its `auth.paths` is set, so a request is rejected before its body is
 * read, decompressed, or validated; register it as `onRequest` too when
 * adding it yourself.
 *
 * It tests the route pattern (`request.routeOptions.url`, e.g.
 * `/api/users/:id`), not the request path, so requests that match no route
 * get their 404 without a token check. Wildcards also match segments that
 * start with a dot (picomatch's `dot` option), so `/api/**` protects
 * `/api/.well-known/x` too. On a protected route, it passes the
 * `Authorization` header to `verifyToken` and stores the claims it returns
 * as `request.tokenClaims`; when it returns anything but an object
 * (`undefined`, or `true` from a JavaScript verifier), it throws a Boom 401 with an RFC 6750 challenge:
 * `WWW-Authenticate: Bearer realm="<realm>"` when the request has no bearer
 * credentials, and `Bearer realm="<realm>", error="invalid_token"` when the
 * token was rejected. The realm is quoted, with `"` and `\` escaped.
 *
 * @param options - The protected `paths` (picomatch globs, e.g.
 *   `["/api/**"]`), the `verifyToken` function, and the `realm` of the
 *   `WWW-Authenticate` challenge (RFC 6750; defaults to `"api"`); see
 *   {@link AuthOptions}.
 * @throws {Error} When `realm` holds a character that an HTTP header value
 *   cannot carry (a control character, or one above U+00FF).
 * @returns An async Fastify `onRequest` (or `preHandler`) hook that
 *   enforces bearer-token authentication on routes matching `paths`.
 */
export function createAuthHook({
    paths,
    verifyToken,
    realm = "api",
}: AuthOptions): (
    request: FastifyRequest,
    reply: FastifyReply,
) => Promise<void> {
    if (!isHeaderText(realm)) {
        throw new Error(
            `The auth realm holds a character an HTTP header cannot carry: ${JSON.stringify(realm)}`,
        )
    }
    const challenge = `Bearer realm=${quotedString(realm)}`
    const isProtected = matchAuthPaths(paths)
    return async function authHook(
        request: FastifyRequest,
        _reply: FastifyReply,
    ): Promise<void> {
        if (!isProtected(request.routeOptions.url ?? "")) {
            return
        }
        const claims = await verifyToken(request.headers.authorization)
        // Fail closed: only an object of claims lets the request through,
        // whatever a JavaScript verifier returns (e.g. `true` or `null`).
        if (typeof claims !== "object" || claims === null) {
            const error = unauthorized(UNAUTHORIZED_MESSAGE)
            // RFC 6750 §3.1: no error code when the request carries no
            // bearer token at all.
            error.output.headers["WWW-Authenticate"] =
                bearerToken(request.headers.authorization) === undefined
                    ? challenge
                    : `${challenge}, error="invalid_token"`
            throw error
        }
        request.tokenClaims = claims
    }
}
