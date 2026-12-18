import { methodNotAllowed } from "@hapi/boom"
import type { HTTPMethods, RouteHandlerMethod } from "fastify"

/**
 * Creates a Fastify route handler that responds with `405 Method Not Allowed`,
 * advertising the permitted methods via the `Allow` header (RFC 9110 §10.2.1).
 *
 * Intended for the catch-all route of a path whose allowed methods are handled
 * by separate route definitions, e.g.:
 * ```ts
 * routes.set("INDEX_405", {
 *     method: ["DELETE", "PATCH", "POST", "PUT", "OPTIONS"],
 *     url: "/",
 *     handler: createMethodNotAllowedHandler(["GET", "HEAD"]),
 * })
 * ```
 *
 * @param allowedMethods - The HTTP methods permitted on the route, joined into
 *   the `Allow` response header (e.g. `["GET", "HEAD"]`).
 * @returns A Fastify route handler that throws a Boom `405` error carrying
 *   the `Allow` header, which {@link defaultErrorHandler} sends.
 */
export function createMethodNotAllowedHandler(
    allowedMethods: readonly HTTPMethods[],
): RouteHandlerMethod {
    const allow = [...allowedMethods]
    return async () => {
        throw methodNotAllowed(undefined, undefined, allow)
    }
}
