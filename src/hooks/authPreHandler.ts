import { unauthorized } from "@hapi/boom"
import type { FastifyReply, FastifyRequest } from "fastify"
import picomatch from "picomatch"

/**
 * Creates a Fastify `preHandler` hook enforcing bearer-token authentication
 * on the routes whose URL pattern matches one of the given glob patterns
 * ({@link launcher} registers it globally when `locals.authPaths` is set).
 *
 * It tests the route pattern (`request.routeOptions.url`, e.g.
 * `/api/users/:id`), not the request path, so requests that match no route
 * get their 404 without a token check. Wildcards also match segments that
 * start with a dot (picomatch's `dot` option), so `/api/**` protects
 * `/api/.well-known/x` too. On a protected route, it passes the
 * `Authorization` header to the `verifyToken` decorator; when that returns
 * `false`, it throws a Boom 401 and sets
 * `WWW-Authenticate: Bearer realm="<realm>"`.
 *
 * @param authPaths - Array of picomatch glob patterns (e.g. `["/api/**"]`).
 * @param realm - Protection-space label used in the `WWW-Authenticate` challenge
 *   (RFC 6750). Typically the Keycloak realm name. Defaults to `"api"`.
 * @returns An async Fastify `preHandler` hook that enforces bearer-token
 *   authentication on routes matching `authPaths`.
 */
export function createAuthPreHandler(
    authPaths: string[],
    realm = "api",
): (request: FastifyRequest, reply: FastifyReply) => Promise<void> {
    // Route patterns are URLs, not file names: a segment starting with "."
    // (e.g. /api/.well-known/x) must match "*" and "**" like any other.
    const isProtected = picomatch(authPaths, { dot: true })
    return async function authPreHandler(
        request: FastifyRequest,
        _reply: FastifyReply,
    ): Promise<void> {
        if (!isProtected(request.routeOptions.url ?? "")) {
            return
        }
        const isAuthorized = await request.server.verifyToken(
            request.headers.authorization,
        )
        if (!isAuthorized) {
            const error = unauthorized("Missing or invalid bearer token")
            error.output.headers["WWW-Authenticate"] = `Bearer realm="${realm}"`
            throw error
        }
    }
}
