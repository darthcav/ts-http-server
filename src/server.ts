import { notFound } from "@hapi/boom"
import type { Logger } from "@logtape/logtape"
import Fastify, {
    type FastifyInstance,
    type FastifyServerOptions,
    type RouteOptions,
} from "fastify"
import defaultErrorHandler from "./defaults/defaultErrorHandler.ts"
import defaultFastifyOptions from "./defaults/defaultFastifyOptions.ts"
import { createAuthHook } from "./hooks/authHook.ts"
import logRequest from "./hooks/logRequest.ts"
import logResponse from "./hooks/logResponse.ts"
import type { AuthOptions, PluginEntry, ServerLocals } from "./types.ts"

/**
 * Options of {@link createServer}.
 */
export type ServerOptions = {
    /**
     * Application logger: Fastify logs under its category, and `listen`
     * errors are logged through it.
     */
    logger: Logger
    /** Application locals decorated onto the Fastify instance. */
    locals: ServerLocals
    /**
     * Bearer-token authentication. When omitted, or when `auth.paths` is
     * empty, no route requires a token.
     */
    auth?: AuthOptions | undefined
    /**
     * Maximum number of concurrent connections; the server drops new ones
     * past it (`server.maxConnections`), so idle sockets of one client cannot
     * use up the process's file descriptors. Defaults to `10000`; keep it
     * below the descriptor limit (`ulimit -n`).
     */
    maxConnections?: number | undefined
    /** Map of named plugins to register, in insertion order. */
    plugins: ReadonlyMap<string, PluginEntry>
    /** Map of named routes to register, in insertion order. */
    routes: ReadonlyMap<string, RouteOptions>
    /**
     * Map of named decorators to add to the Fastify instance, in insertion
     * order. It is iterated as given, so JavaScript callers may pass any
     * iterable of `[name, value]` pairs.
     */
    decorators?: ReadonlyMap<string, unknown> | undefined
    /**
     * Optional Fastify server options, merged over
     * {@link defaultFastifyOptions}. An option set to `undefined` keeps the
     * default instead of erasing it (e.g. `requestTimeout: undefined` keeps
     * 120 seconds, where Fastify would turn the timeout off); any other value,
     * `0` or `false` included, replaces it.
     */
    fastifyOptions?:
        | {
              [Key in keyof FastifyServerOptions]?:
                  | FastifyServerOptions[Key]
                  | undefined
          }
        | undefined
}

/**
 * Returns the options of `options` that are not `undefined`, so that
 * spreading them over the defaults cannot replace a default with
 * `undefined`.
 */
function definedOptions(
    options: ServerOptions["fastifyOptions"],
): FastifyServerOptions {
    return Object.fromEntries(
        Object.entries(options ?? {}).filter(
            ([, value]) => value !== undefined,
        ),
    )
}

/**
 * Creates a Fastify HTTP server with the given configuration, without
 * starting it.
 *
 * Steps performed:
 * 1. Creates a `FastifyInstance` from {@link defaultFastifyOptions} merged with the options of
 *    `fastifyOptions` that are not `undefined`, and caps its connections at `maxConnections` (default `10000`).
 * 2. Decorates the instance with `locals` and any extra `decorators`, and
 *    the requests with `tokenClaims` (`undefined` until the auth hook
 *    sets it).
 * 3. Registers the `plugins` in their `Map` order, then the `routes` in
 *    theirs, in the root scope. The routes are added once the plugins have
 *    loaded, so plugin `onRoute` hooks (e.g. per-route `helmet` or
 *    `decompress` options) apply to them.
 * 4. Sets a `notFound` handler (throws Boom 404) and {@link defaultErrorHandler}.
 * 5. Registers the {@link logRequest} hook as an `onRequest` hook, then
 *    the {@link createAuthHook} hook as one when `auth.paths` is
 *    non-empty, so requests without a valid token are rejected before
 *    their body is read, decompressed or validated; and the
 *    {@link logResponse} hook as an `onResponse` hook.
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
    auth,
    maxConnections,
    plugins,
    routes,
    decorators,
    fastifyOptions,
}: ServerOptions): FastifyInstance {
    const fastify = Fastify({
        ...defaultFastifyOptions(logger),
        ...definedOptions(fastifyOptions),
    })
    fastify.server.maxConnections = maxConnections ?? 10_000

    fastify.decorate("locals", locals)
    fastify.decorateRequest("tokenClaims", undefined)

    for (const [key, value] of decorators ?? []) {
        fastify.decorate(key, value)
    }

    for (const value of plugins.values()) {
        void fastify.register(value.plugin, value.opts ?? {})
    }

    // Added once the plugins have loaded, so their onRoute hooks see these
    // routes, in the root scope with its hooks, not-found handler and error
    // handler. The callback takes no error argument, so a plugin error
    // still rejects ready() and listen().
    void fastify.after(() => {
        for (const value of routes.values()) {
            fastify.route(value)
        }
    })

    fastify.setNotFoundHandler(async (_request, _reply) => {
        throw notFound()
    })

    fastify.setErrorHandler(defaultErrorHandler)

    // Before the auth hook, so the requests it rejects are logged too.
    fastify.addHook("onRequest", logRequest)

    // onRequest, not preHandler: the body of an unauthenticated request must
    // not be parsed, decompressed or validated (a 400 would answer first).
    if (auth?.paths.length) {
        fastify.addHook("onRequest", createAuthHook(auth))
    }

    fastify.addHook("onResponse", logResponse)

    return fastify
}
