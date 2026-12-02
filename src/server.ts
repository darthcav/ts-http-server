import { notFound } from "@hapi/boom"
import Fastify, { type FastifyInstance } from "fastify"
import defaultErrorHandler from "./defaults/defaultErrorHandler.ts"
import defaultFastifyOptions from "./defaults/defaultFastifyOptions.ts"
import { createAuthPreHandler } from "./hooks/authPreHandler.ts"
import onResponse from "./hooks/onResponse.ts"
import preHandler from "./hooks/preHandler.ts"
import type { ServerOptions, TokenVerifier } from "./types.ts"

/** The `verifyToken` decorator when none is given: rejects every token. */
const denyAllTokens: TokenVerifier = async () => false

/**
 * Creates a Fastify HTTP server with the given configuration, without
 * starting it.
 *
 * Steps performed:
 * 1. Creates a `FastifyInstance` from {@link defaultFastifyOptions} merged with `opts`,
 *    and caps its connections at `locals.maxConnections` (default `10000`).
 * 2. Decorates the instance with `locals`, `verifyToken` (rejecting every
 *    token when omitted), and any extra `decorators`.
 * 3. Registers the `plugins` in their `Map` order, then the `routes` in
 *    theirs, in the root scope. The routes are added once the plugins have
 *    loaded, so plugin `onRoute` hooks (e.g. per-route `helmet` or
 *    `decompress` options) apply to them.
 * 4. Sets a `notFound` handler (throws Boom 404) and {@link defaultErrorHandler}.
 * 5. Registers the {@link createAuthPreHandler} hook as an `onRequest` hook
 *    when `locals.authPaths` is non-empty, so requests without a valid
 *    token are rejected before their body is read, decompressed or
 *    validated; then the {@link preHandler} and {@link onResponse} hooks.
 *
 * The plugins load when the server starts: call
 * `await fastify.listen({ host, port })` to serve requests (with a `host`
 * that is not empty, since Node listens on every interface for an empty
 * one), or `await fastify.ready()` and `fastify.inject()` to test it
 * without a socket. A `listen` failure (e.g. `EADDRINUSE`) rejects the
 * promise `listen` returns.
 *
 * @param opts - Options object configuring the server; see {@link ServerOptions} for details.
 * @returns The `FastifyInstance`, not yet listening.
 */
export function createServer({
    logger,
    locals,
    plugins,
    routes,
    decorators,
    verifyToken,
    opts,
}: ServerOptions): FastifyInstance {
    const fastify = Fastify({
        ...defaultFastifyOptions(logger),
        ...opts,
    })
    fastify.server.maxConnections = locals.maxConnections ?? 10_000

    fastify.decorate("locals", locals)
    fastify.decorate("verifyToken", verifyToken ?? denyAllTokens)

    for (const [key, value] of decorators ?? []) {
        fastify.decorate(key, value)
    }

    for (const value of plugins.values()) {
        void fastify.register(value.plugin, value.opts ?? {})
    }

    // Queued after the plugins, so their onRoute hooks see these routes.
    // skip-override keeps the routes in the root scope, with its hooks,
    // not-found handler and error handler.
    const registerRoutes = async (instance: FastifyInstance): Promise<void> => {
        for (const value of routes.values()) {
            instance.route(value)
        }
    }
    Object.defineProperty(registerRoutes, Symbol.for("skip-override"), {
        value: true,
    })
    void fastify.register(registerRoutes)

    fastify.setNotFoundHandler(async (_request, _reply) => {
        throw notFound()
    })

    fastify.setErrorHandler(defaultErrorHandler)

    // onRequest, not preHandler: the body of an unauthenticated request must
    // not be parsed, decompressed or validated (a 400 would answer first).
    if (locals.authPaths?.length) {
        fastify.addHook(
            "onRequest",
            createAuthPreHandler(locals.authPaths, locals.authRealm),
        )
    }

    fastify.addHook("preHandler", preHandler)
    fastify.addHook("onResponse", onResponse)

    return fastify
}
