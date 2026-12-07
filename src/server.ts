import FastifyAccepts from "@fastify/accepts"
import { notFound } from "@hapi/boom"
import type { Logger } from "@logtape/logtape"
import Fastify, {
    type FastifyInstance,
    type FastifyReply,
    type FastifyRequest,
    type FastifyServerOptions,
    type RouteHandlerMethod,
    type RouteOptions,
} from "fastify"
import defaultErrorHandler from "./defaults/defaultErrorHandler.ts"
import defaultFastifyOptions from "./defaults/defaultFastifyOptions.ts"
import { createAuthHook } from "./hooks/authHook.ts"
import logRequest from "./hooks/logRequest.ts"
import logResponse from "./hooks/logResponse.ts"
import type { PluginEntry, ServerLocals, TokenVerifier } from "./types.ts"
import omitUndefined from "./utils/omitUndefined.ts"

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
     * Verifies the bearer token of each request to a route whose
     * `config.auth` is set, e.g. {@link createOidcVerifier}. Without it,
     * a route that sets `config.auth` fails the server's startup, so no
     * route that requires a token is served without one.
     */
    verifyToken?: TokenVerifier
    /**
     * URL patterns of the routes that require a bearer token, besides the
     * routes that set `config.auth`: an entry ending in `*` marks every
     * route whose URL starts with the text before it (`/api/*`), and the URL
     * without the `/*` (`/api`, the URL of the `/` route of a plugin with
     * that prefix), any other entry the routes of that exact URL
     * (`/health`). They are compared with the route URLs as registered,
     * plugin prefix included (`/users/:id`), plugin routes and the `HEAD`
     * routes included, not with request paths, case-sensitively unless the
     * `caseSensitive` router option of `fastifyOptions` is `false`, and
     * each matching route gets `config: { auth: true }` when it is added. An entry must
     * start with `/` and may hold `*` only as its last character; an entry
     * that matches no route makes `ready()` and `listen()` reject.
     */
    authPaths?: readonly string[]
    /**
     * Maximum number of concurrent connections; the server drops new ones
     * past it (`server.maxConnections`), so idle sockets of one client cannot
     * use up the process's file descriptors. Defaults to `10000`; keep it
     * below the descriptor limit (`ulimit -n`). Must be an integer of at
     * least 1, or `Infinity` for no limit: Node drops every connection for
     * `0` or a negative number, and sets no limit for `NaN`.
     */
    maxConnections?: number
    /**
     * Named plugins to register, in order, after `@fastify/accepts`, which
     * {@link createServer} always registers itself: plugins that list it too
     * are rejected. Any iterable of `[name, entry]` pairs, such as the
     * `Map` of `defaultPlugins()` or an array; a name may appear once.
     */
    plugins: Iterable<readonly [string, PluginEntry]>
    /**
     * Named routes to register, in order. Any iterable of
     * `[name, route]` pairs, such as the `Map` of `defaultRoutes()` or
     * an array; a name may appear once.
     */
    routes: Iterable<readonly [string, RouteOptions]>
    /**
     * Named decorators to add to the Fastify instance, in order. Any
     * iterable of `[name, value]` pairs, such as a `Map` or an array; a
     * name may appear once.
     */
    decorators?: Iterable<readonly [string, unknown]>
    /**
     * Handles the errors of the root scope in place of
     * {@link defaultErrorHandler}: what the routes, the hooks (the auth hook
     * included) and the not-found handler throw, and Fastify's own errors
     * (e.g. `400` for an invalid body). A plugin can still set its own for
     * the routes of its scope. To handle some errors and leave the others to
     * the default, return `defaultErrorHandler(error, request, reply)` from
     * it. Set it here, not with `setErrorHandler()` on the returned
     * instance, which Fastify warns about (`FSTWRN004`).
     */
    errorHandler?: (
        this: FastifyInstance,
        error: unknown,
        request: FastifyRequest,
        reply: FastifyReply,
    ) => unknown
    /**
     * Answers the requests that match no route, in place of the default
     * handler, which throws a Boom `404` for the error handler to answer.
     * Set it here: Fastify throws for a second not-found handler in the root
     * scope, so `setNotFoundHandler()` on the returned instance fails. A
     * plugin with a prefix can still set its own.
     */
    notFoundHandler?: RouteHandlerMethod
    /**
     * Optional Fastify server options, merged over
     * {@link defaultFastifyOptions}: any value, `0` or `false` included,
     * replaces the default. An option that a JavaScript caller (or a
     * `FastifyServerOptions` built without `exactOptionalPropertyTypes`) sets
     * to `undefined` keeps the default instead of erasing it (e.g.
     * `requestTimeout: undefined` keeps 120 seconds, where Fastify would turn
     * the timeout off).
     */
    fastifyOptions?: FastifyServerOptions
}

/** An {@link ServerOptions.authPaths} entry: `/`, then `*` at most at the end. */
const AUTH_PATH = /^\/[^*]*\*?$/

/**
 * Returns the test of an {@link ServerOptions.authPaths} entry on a route
 * URL: a prefix test for an entry ending in `*` (which also matches the
 * URL without its `/*`), else an equality test; without `caseSensitive`,
 * in any letter case.
 *
 * @throws {Error} When the entry does not start with `/`, or holds `*`
 *   elsewhere than at its end.
 */
function authPathTest(
    path: string,
    caseSensitive: boolean,
): (url: string) => boolean {
    if (!AUTH_PATH.test(path)) {
        throw new Error(
            `createServer() got an authPaths entry that is neither a route URL nor a prefix ending in *: ${path}`,
        )
    }
    const fold = caseSensitive
        ? (text: string) => text
        : (text: string) => text.toLowerCase()
    const entry = fold(path)
    const prefix = entry.slice(0, -1)
    // "/api/*" covers "/api" too: the URL of the "/" route of a plugin with
    // the prefix "/api", whose "/api/" twin gets no onRoute call of its own.
    const bare = prefix.endsWith("/") ? prefix.slice(0, -1) : prefix
    return entry.endsWith("*")
        ? (url) => fold(url).startsWith(prefix) || fold(url) === bare
        : (url) => fold(url) === entry
}

/**
 * Reads the `[name, value]` pairs of `entries` once, in order.
 *
 * @param entries - The pairs, from any iterable (a one-shot iterator too).
 * @param option - The {@link ServerOptions} field, for the error message.
 * @returns The pairs, as an array.
 * @throws {Error} When a name appears more than once.
 */
function namedEntries<T>(
    entries: Iterable<readonly [string, T]>,
    option: string,
): (readonly [string, T])[] {
    const names = new Set<string>()
    const pairs: (readonly [string, T])[] = []
    for (const [name, value] of entries) {
        if (names.has(name)) {
            throw new Error(
                `createServer() got the ${option} name "${name}" more than once`,
            )
        }
        names.add(name)
        pairs.push([name, value])
    }
    return pairs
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
 * 3. Registers `@fastify/accepts` (the error handler and the default routes
 *    negotiate the response format with `request.accepts()`), then the
 *    `plugins` in their order, then the `routes` in theirs, in the root
 *    scope. The routes are added once the plugins have loaded, so plugin
 *    `onRoute` hooks (e.g. per-route `helmet` or `decompress` options)
 *    apply to them.
 * 4. Sets the `notFoundHandler` (by default, one that throws a Boom 404) and
 *    the `errorHandler` (by default, {@link defaultErrorHandler}).
 * 5. With `authPaths`, sets `config.auth` on the routes they match, as
 *    the routes are added (an `onRoute` hook), and logs their URLs once
 *    the server is ready.
 * 6. Registers the {@link logRequest} hook as an `onRequest` hook, then,
 *    with `verifyToken`, the {@link createAuthHook} hook as one, so
 *    requests to the routes whose `config.auth` is set are rejected
 *    without a valid token before their body is read, decompressed or
 *    validated; and the {@link logResponse} hook as an `onResponse` hook.
 *    Without `verifyToken`, an `onRoute` hook rejects the routes whose
 *    `config.auth` is set, so `ready()` and `listen()` reject.
 *
 * The plugins load when the server starts: call
 * `await fastify.listen({ host, port })` to serve requests (with a `host`
 * that is not empty, since Node listens on every interface for an empty
 * one), or `await fastify.ready()` and `fastify.inject()` to test it
 * without a socket. A `listen` failure (e.g. `EADDRINUSE`) rejects the
 * promise `listen` returns.
 *
 * `plugins`, `routes` and `decorators` are read once, when it is called:
 * entries added to them later are not registered.
 *
 * @param opts - Options object configuring the server; see {@link ServerOptions} for details.
 * @returns The `FastifyInstance`, not yet listening.
 * @throws {RangeError} When `maxConnections` is neither an integer of at
 *   least 1 nor `Infinity`.
 * @throws {Error} When an `authPaths` entry does not start with `/`, or
 *   holds `*` elsewhere than at its end.
 * @throws {Error} When a name appears more than once in `plugins`,
 *   `routes` or `decorators`.
 * @throws {Error} When `plugins` lists `@fastify/accepts`, which
 *   {@link createServer} registers itself (Fastify would fail to start with
 *   a duplicate `accepts` decorator).
 */
export function createServer({
    logger,
    locals,
    verifyToken,
    authPaths,
    maxConnections,
    plugins,
    routes,
    decorators,
    errorHandler,
    notFoundHandler,
    fastifyOptions,
}: ServerOptions): FastifyInstance {
    if (
        maxConnections !== undefined &&
        maxConnections !== Number.POSITIVE_INFINITY &&
        !(Number.isSafeInteger(maxConnections) && maxConnections >= 1)
    ) {
        throw new RangeError(
            `maxConnections must be an integer from 1, or Infinity for no limit: ${maxConnections}`,
        )
    }
    // Fastify routes case-insensitively when either option is false, the
    // router's first; the route URLs keep the case they are written in.
    const caseSensitive =
        (fastifyOptions?.routerOptions?.caseSensitive ??
            fastifyOptions?.caseSensitive) !== false
    const authPathTests = new Map(
        (authPaths ?? []).map((path) => [
            path,
            authPathTest(path, caseSensitive),
        ]),
    )
    const pluginEntries = namedEntries(plugins, "plugins")
    const routeEntries = namedEntries(routes, "routes")
    const decoratorEntries = namedEntries(decorators ?? [], "decorators")
    for (const [name, value] of pluginEntries) {
        if (value.plugin === FastifyAccepts) {
            throw new Error(
                `createServer() registers @fastify/accepts itself: remove the "${name}" plugin`,
            )
        }
    }

    const fastify = Fastify({
        ...defaultFastifyOptions(logger),
        ...omitUndefined(fastifyOptions ?? {}),
    })
    fastify.server.maxConnections = maxConnections ?? 10_000

    fastify.decorate("locals", locals)
    fastify.decorateRequest("tokenClaims", undefined)

    for (const [key, value] of decoratorEntries) {
        fastify.decorate(key, value)
    }

    // Always there: the error handler and the default routes negotiate the
    // response format with request.accepts().
    void fastify.register(FastifyAccepts)
    for (const [, value] of pluginEntries) {
        void fastify.register(value.plugin, value.opts ?? {})
    }

    // Added once the plugins have loaded, so their onRoute hooks see these
    // routes, in the root scope with its hooks, not-found handler and error
    // handler. The callback takes no error argument, so a plugin error
    // still rejects ready() and listen(); it is async, so an error of
    // fastify.route() (e.g. a duplicate route, or an onRoute hook throwing) rejects them too
    // instead of escaping avvio, which would wait for its plugin timeout.
    void fastify.after(async () => {
        for (const [, value] of routeEntries) {
            fastify.route(value)
        }
    })

    // Once each: Fastify throws for a second not-found handler in a scope,
    // and warns about a second error handler.
    fastify.setNotFoundHandler(
        notFoundHandler ??
            (async (_request, _reply) => {
                throw notFound()
            }),
    )

    fastify.setErrorHandler(errorHandler ?? defaultErrorHandler)

    // Before the auth hook, so the requests it rejects are logged too.
    fastify.addHook("onRequest", logRequest)

    if (authPathTests.size > 0) {
        // Before the routes are added, and before the onRoute hooks of the
        // plugins (OpenAPI) and of the missing-verifier check below.
        const unmatched = new Set(authPathTests.keys())
        const protectedUrls = new Set<string>()
        fastify.addHook("onRoute", (route) => {
            let matched = false
            for (const [path, matches] of authPathTests) {
                if (matches(route.url)) {
                    unmatched.delete(path)
                    matched = true
                }
            }
            if (matched) {
                protectedUrls.add(route.url)
                route.config = { ...route.config, auth: true }
            }
        })
        fastify.addHook("onReady", async () => {
            if (unmatched.size > 0) {
                throw new Error(
                    `createServer() got authPaths entries that match no route: ${[...unmatched].join(", ")}`,
                )
            }
            logger.info`Routes requiring a token (authPaths): ${[...protectedUrls].join(", ")}`
        })
    }

    // onRequest, not preHandler: the body of an unauthenticated request must
    // not be parsed, decompressed or validated (a 400 would answer first).
    if (verifyToken) {
        fastify.addHook("onRequest", createAuthHook(verifyToken))
    } else {
        // Fail closed: a route requiring a token is never served without a
        // verifier.
        fastify.addHook("onRoute", (route) => {
            if (route.config?.auth) {
                throw new Error(
                    `createServer() got no verifyToken, but the route ${String(route.method)} ${route.url} requires a token (config.auth or authPaths)`,
                )
            }
        })
    }

    fastify.addHook("onResponse", logResponse)

    return fastify
}
