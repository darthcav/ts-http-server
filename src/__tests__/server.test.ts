import {
    deepEqual,
    equal,
    match,
    ok,
    rejects,
    throws,
} from "node:assert/strict"
import { after, before, suite, test } from "node:test"
import { getDummyLogger } from "@darthcav/ts-utils"
import { isBoolean, isString } from "@darthcav/ts-utils/core"
import FastifyAccepts from "@fastify/accepts"
import FastifyHelmet from "@fastify/helmet"
import { badRequest, internal } from "@hapi/boom"
import type {
    FastifyBaseLogger,
    FastifyInstance,
    FastifyServerOptions,
    RouteOptions,
} from "fastify"
import fastifyPlugin from "fastify-plugin"
import defaultErrorHandler from "../defaults/defaultErrorHandler.ts"
import { createServer, type ServerOptions } from "../server.ts"
import type { PluginEntry } from "../types.ts"
import { definePlugin } from "../utils/definePlugin.ts"
import { isErrorBody, readJson, shape, startServer } from "./helpers.ts"

/** The JSON body of the test routes. */
const isOkBody = shape<{ ok: boolean }>({ ok: isBoolean })

// ---------------------------------------------------------------------------
// Minimal test logger (no real I/O)
// ---------------------------------------------------------------------------

const testLogger = getDummyLogger()

// ---------------------------------------------------------------------------
// Minimal plugins and routes (no EJS/static required)
// ---------------------------------------------------------------------------

const plugins = new Map<string, PluginEntry>()

const routes = new Map<string, RouteOptions>([
    [
        "JSON_OK",
        {
            method: "GET",
            url: "/",
            handler: async (_request, reply) => reply.send({ ok: true }),
        },
    ],
    [
        "JSON_405",
        {
            method: ["POST", "PUT", "DELETE", "PATCH"],
            url: "/",
            handler: async (_request, reply) => {
                reply.header("allow", "GET, HEAD")
                return reply.status(405).send({ statusCode: 405 })
            },
        },
    ],
    [
        "ERROR_ROUTE",
        {
            method: "GET",
            url: "/error",
            handler: async () => {
                throw new Error("test server error")
            },
        },
    ],
    [
        "BOOM_INTERNAL",
        {
            method: "GET",
            url: "/boom-internal",
            handler: async () => {
                throw internal("db password rejected")
            },
        },
    ],
    [
        "BOOM_CLIENT",
        {
            method: "GET",
            url: "/boom-client",
            handler: async () => {
                throw badRequest("Missing field: name")
            },
        },
    ],
    [
        "ERROR_INVALID_STATUS",
        {
            method: "GET",
            url: "/error-invalid-status",
            handler: async (
                _request: import("fastify").FastifyRequest,
                reply: import("fastify").FastifyReply,
            ) => {
                reply.status(600)
                throw new Error("error with out-of-range status code")
            },
        },
    ],
    [
        "ERROR_VALID_STATUS",
        {
            method: "GET",
            url: "/error-valid-status",
            handler: async (
                _request: import("fastify").FastifyRequest,
                reply: import("fastify").FastifyReply,
            ) => {
                reply.status(503)
                throw new Error("error with valid 5xx status code")
            },
        },
    ],
])

// ---------------------------------------------------------------------------
// HTTP server suite
// ---------------------------------------------------------------------------

suite("createServer [HTTP]", () => {
    let base: string
    let server: FastifyInstance

    before(async () => {
        ;({ server, base } = await startServer({
            logger: testLogger,
            plugins,
            routes,
        }))
    })

    after(async () => {
        await server.close()
    })

    test("caps the connections at 10000 by default", () => {
        equal(server.server.maxConnections, 10_000)
    })

    test("rejects a maxConnections that is not an integer from 1 or Infinity", () => {
        // Node drops every connection for 0 or -1, and sets no limit for NaN.
        for (const maxConnections of [0, -1, Number.NaN, 1.5]) {
            throws(
                () =>
                    createServer({
                        logger: testLogger,
                        locals: {},
                        plugins: [],
                        routes: [],
                        maxConnections,
                    }),
                {
                    name: "RangeError",
                    message: `maxConnections must be an integer from 1, or Infinity for no limit: ${maxConnections}`,
                },
                String(maxConnections),
            )
        }
    })

    test("accepts a maxConnections of 1 or Infinity", async () => {
        for (const maxConnections of [1, Number.POSITIVE_INFINITY]) {
            const instance = createServer({
                logger: testLogger,
                locals: {},
                plugins: [],
                routes: [],
                maxConnections,
            })
            equal(instance.server.maxConnections, maxConnections)
            await instance.close()
        }
    })

    test("applies the request timeout of defaultFastifyOptions", () => {
        equal(server.server.requestTimeout, 120_000)
        // Node's own headers timeout stays below it.
        ok(server.server.headersTimeout <= server.server.requestTimeout)
    })

    test("GET / → 200 JSON", async () => {
        const res = await fetch(`${base}/`)
        equal(res.status, 200)
        const body = await readJson(res, isOkBody)
        equal(body.ok, true)
    })

    test("POST / → 405", async () => {
        const res = await fetch(`${base}/`, { method: "POST" })
        equal(res.status, 405)
        equal(res.headers.get("allow"), "GET, HEAD")
    })

    test("GET /missing → 404 JSON", async () => {
        const res = await fetch(`${base}/missing`, {
            headers: { accept: "application/json" },
        })
        equal(res.status, 404)
        equal(
            res.headers.get("content-type"),
            "application/json; charset=utf-8",
        )
        const body = await readJson(res, isErrorBody)
        ok(body.statusCode)
        equal(body.statusCode, 404)
    })

    test("GET /missing → 404 plain text", async () => {
        const res = await fetch(`${base}/missing`, {
            headers: { accept: "text/plain" },
        })
        equal(res.status, 404)
    })

    test("GET /error → 500 JSON with generic message (no leak)", async () => {
        const res = await fetch(`${base}/error`, {
            headers: { accept: "application/json" },
        })
        equal(res.status, 500)
        // Boom's generic message: the thrown error's own message never leaks.
        deepEqual(await readJson(res, isErrorBody), {
            statusCode: 500,
            error: "Internal Server Error",
            message: "An internal server error occurred",
        })
    })

    test("GET /error → 500 plain text with generic message (no leak)", async () => {
        const res = await fetch(`${base}/error`, {
            headers: { accept: "text/plain" },
        })
        equal(res.status, 500)
        equal(
            await res.text(),
            "Internal Server Error :: An internal server error occurred",
        )
    })

    test("GET /boom-internal → 500 JSON with Boom's generic message (no leak)", async () => {
        const res = await fetch(`${base}/boom-internal`, {
            headers: { accept: "application/json" },
        })
        equal(res.status, 500)
        const body = await readJson(res, isErrorBody)
        equal(body.statusCode, 500)
        equal(body.error, "Internal Server Error")
        equal(body.message, "An internal server error occurred")
        ok(!JSON.stringify(body).includes("db password rejected"))
    })

    test("GET /boom-internal → 500 plain text with Boom's generic message (no leak)", async () => {
        const res = await fetch(`${base}/boom-internal`, {
            headers: { accept: "text/plain" },
        })
        equal(res.status, 500)
        const text = await res.text()
        equal(
            text,
            "Internal Server Error :: An internal server error occurred",
        )
    })

    test("GET /boom-client → 400 JSON keeping the client-facing Boom message", async () => {
        const res = await fetch(`${base}/boom-client`, {
            headers: { accept: "application/json" },
        })
        equal(res.status, 400)
        const body = await readJson(res, isErrorBody)
        equal(body.statusCode, 400)
        equal(body.error, "Bad Request")
        equal(body.message, "Missing field: name")
    })

    test("GET /error-invalid-status → 500 (statusCode > 599 reset to 500)", async () => {
        const res = await fetch(`${base}/error-invalid-status`, {
            headers: { accept: "application/json" },
        })
        equal(res.status, 500)
        const body = await readJson(res, isErrorBody)
        equal(body.message, "An internal server error occurred")
        ok(!JSON.stringify(body).includes("out-of-range status code"))
    })

    test("GET /error-valid-status → 503 (valid 4xx–5xx status preserved, generic message)", async () => {
        const res = await fetch(`${base}/error-valid-status`, {
            headers: { accept: "application/json" },
        })
        equal(res.status, 503)
        const body = await readJson(res, isErrorBody)
        // Message is genericised to the status reason phrase, not the thrown text.
        equal(body.message, "Service Unavailable")
        ok(!JSON.stringify(body).includes("valid 5xx status code"))
    })
})

// ---------------------------------------------------------------------------
// Plugin onRoute hooks suite
// ---------------------------------------------------------------------------

suite("createServer plugin onRoute hooks [HTTP]", () => {
    let base: string
    let server: FastifyInstance

    // Stands in for onRoute-based plugins such as rate limiters: it tags
    // every route added after it loads, in the root scope.
    const tagRoutes = fastifyPlugin(async (instance: FastifyInstance) => {
        instance.addHook("onRoute", (routeOptions) => {
            routeOptions.onRequest = async (_request, reply) => {
                reply.header("x-tagged", "yes")
            }
        })
    })

    before(async () => {
        ;({ server, base } = await startServer({
            logger: testLogger,
            maxConnections: 100,
            plugins: new Map<string, PluginEntry>([
                ["@fastify/helmet", definePlugin(FastifyHelmet)],
                ["tagRoutes", definePlugin(tagRoutes)],
            ]),
            routes: new Map<string, RouteOptions>([
                [
                    "STRICT",
                    {
                        method: "GET",
                        url: "/strict",
                        helmet: { frameguard: { action: "deny" } },
                        handler: async () => ({ ok: true }),
                    },
                ],
            ]),
        }))
    })

    after(async () => {
        await server.close()
    })

    test("caps the connections at maxConnections", () => {
        equal(server.server.maxConnections, 100)
    })

    test("onRoute hooks of the plugins apply to the routes Map", async () => {
        const res = await fetch(`${base}/strict`)
        equal(res.status, 200)
        equal(res.headers.get("x-tagged"), "yes")
    })

    test("per-route helmet options apply to the routes Map", async () => {
        const res = await fetch(`${base}/strict`)
        equal(res.headers.get("x-frame-options"), "DENY")
    })

    test("the root not-found and error handlers still apply", async () => {
        const res = await fetch(`${base}/missing`, {
            headers: { accept: "application/json" },
        })
        equal(res.status, 404)
        equal(res.headers.get("x-frame-options"), "SAMEORIGIN")
    })
})

// ---------------------------------------------------------------------------
// Without listening
// ---------------------------------------------------------------------------

suite("createServer without listening", () => {
    test("returns the instance without listening; inject serves requests", async (t) => {
        const server = createServer({
            logger: testLogger,
            locals: {},
            plugins,
            routes,
        })
        t.after(() => server.close())

        equal(server.server.listening, false)
        const res = await server.inject({ url: "/" })
        equal(res.statusCode, 200)
        equal((await readJson(res, isOkBody)).ok, true)
        equal(server.server.listening, false)
    })

    test("a listen failure rejects the promise of listen", async (t) => {
        const { server: first, port } = await startServer({ plugins, routes })
        t.after(() => first.close())
        const second = createServer({
            logger: testLogger,
            locals: {},
            plugins,
            routes,
        })
        t.after(() => second.close())

        await rejects(second.listen({ host: "localhost", port }), {
            code: "EADDRINUSE",
        })
    })

    test("registers @fastify/accepts without it in plugins", async (t) => {
        const server = createServer({
            logger: testLogger,
            locals: {},
            plugins: new Map(),
            routes: new Map(),
        })
        t.after(() => server.close())
        await server.ready()
        equal(server.hasRequestDecorator("accepts"), true)
    })

    test("rejects plugins that list @fastify/accepts", () => {
        throws(
            () =>
                createServer({
                    logger: testLogger,
                    locals: {},
                    plugins: new Map([
                        ["accepts", definePlugin(FastifyAccepts)],
                    ]),
                    routes: new Map(),
                }),
            {
                message:
                    'createServer() registers @fastify/accepts itself: remove the "accepts" plugin',
            },
        )
    })

    test("a route Fastify refuses rejects ready() at once", async (t) => {
        const route: RouteOptions = {
            method: "GET",
            url: "/twice",
            handler: async () => ({ ok: true }),
        }
        const server = createServer({
            logger: testLogger,
            locals: {},
            plugins: [],
            routes: [
                ["FIRST", route],
                ["SECOND", route],
            ],
        })
        t.after(() => server.close())
        // The error of fastify.route() itself, not the timeout of avvio
        // (AVV_ERR_READY_TIMEOUT after 10 s).
        await rejects(async () => server.ready(), {
            code: "FST_ERR_DUPLICATED_ROUTE",
        })
    })
})

// ---------------------------------------------------------------------------
// fastifyOptions: an option set to undefined keeps the default
// ---------------------------------------------------------------------------

/** A Fastify logger that records the string messages logged at info. */
function captureInfo(lines: string[]): FastifyBaseLogger {
    const ignore = (): void => {}
    const logger: FastifyBaseLogger = {
        level: "info",
        info: (...args: unknown[]): void => {
            const message = args.find((arg) => typeof arg === "string")
            if (typeof message === "string") {
                lines.push(message)
            }
        },
        debug: ignore,
        error: ignore,
        warn: ignore,
        fatal: ignore,
        trace: ignore,
        silent: ignore,
        child: () => logger,
    }
    return logger
}

suite("createServer — fastifyOptions", () => {
    const create = (fastifyOptions: FastifyServerOptions): FastifyInstance =>
        createServer({
            logger: testLogger,
            locals: {},
            plugins,
            routes,
            fastifyOptions,
        })

    // A JavaScript caller can set an option to undefined, which the types of
    // FastifyServerOptions reject under exactOptionalPropertyTypes.
    test("keeps the defaults of the options set to undefined", async (t) => {
        // @ts-expect-error an option set to undefined, as JavaScript allows
        const server = create({
            requestTimeout: undefined,
            genReqId: undefined,
            trustProxy: undefined,
        })
        t.after(() => server.close())
        const ids: string[] = []
        server.addHook("onRequest", async (request) => {
            ids.push(request.id)
        })
        equal((await server.inject("/")).statusCode, 200)
        equal(server.server.requestTimeout, 120_000)
        // The randomUUID() of defaultFastifyOptions, not Fastify's req-1.
        match(
            ids[0] ?? "",
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
        )
    })

    test("keeps Fastify's own request logging off for logController: undefined", async (t) => {
        const lines: string[] = []
        // @ts-expect-error an option set to undefined, as JavaScript allows
        const server = create({
            loggerInstance: captureInfo(lines),
            logController: undefined,
        })
        t.after(() => server.close())
        equal((await server.inject("/")).statusCode, 200)
        deepEqual(
            lines.filter((line) =>
                /^(incoming request|request completed)$/.test(line),
            ),
            [],
        )
    })

    test("lets a defined value replace a default, 0 included", async (t) => {
        const server = create({ requestTimeout: 0 })
        t.after(() => server.close())
        await server.ready()
        equal(server.server.requestTimeout, 0)
    })
})

// ---------------------------------------------------------------------------
// errorHandler and notFoundHandler
// ---------------------------------------------------------------------------

/** The JSON body of the test error handler. */
const isHandledBody = shape<{ handled: string; root: boolean }>({
    handled: isString,
    root: isBoolean,
})

suite("createServer — errorHandler and notFoundHandler", () => {
    const create = (options: Partial<ServerOptions>): FastifyInstance =>
        createServer({
            logger: testLogger,
            locals: {},
            plugins,
            routes,
            ...options,
        })

    test("errorHandler replaces defaultErrorHandler, for the 404s too", async (t) => {
        const server: FastifyInstance = create({
            errorHandler: async function (error, _request, reply) {
                return reply.code(418).send({
                    handled: error instanceof Error ? error.message : "",
                    root: this === server,
                })
            },
        })
        t.after(() => server.close())

        const failed = await server.inject({ url: "/error" })
        equal(failed.statusCode, 418)
        deepEqual(await readJson(failed, isHandledBody), {
            handled: "test server error",
            root: true,
        })
        const missing = await server.inject({ url: "/missing" })
        equal(missing.statusCode, 418)
        equal((await readJson(missing, isHandledBody)).handled, "Not Found")
    })

    test("errorHandler can leave errors to defaultErrorHandler", async (t) => {
        const server = create({
            errorHandler: async (error, request, reply) => {
                if (
                    error instanceof Error &&
                    error.message === "test server error"
                ) {
                    return reply.code(503).send({ handled: "here", root: true })
                }
                return defaultErrorHandler(error, request, reply)
            },
        })
        t.after(() => server.close())

        equal((await server.inject({ url: "/error" })).statusCode, 503)
        const client = await server.inject({
            url: "/boom-client",
            headers: { accept: "application/json" },
        })
        equal(client.statusCode, 400)
        equal(
            (await readJson(client, isErrorBody)).message,
            "Missing field: name",
        )
    })

    test("notFoundHandler replaces the Boom 404 handler", async (t) => {
        const server = create({
            notFoundHandler: async (request, reply) =>
                reply
                    .code(404)
                    .type("text/plain")
                    .send(`Nothing at ${request.url}`),
        })
        t.after(() => server.close())

        const missing = await server.inject({ url: "/missing" })
        equal(missing.statusCode, 404)
        equal(missing.body, "Nothing at /missing")
        // The error handler stays the default one.
        const failed = await server.inject({
            url: "/error",
            headers: { accept: "application/json" },
        })
        equal(failed.statusCode, 500)
        equal((await readJson(failed, isErrorBody)).statusCode, 500)
    })

    test("keeps the default handlers for options set to undefined", async (t) => {
        // @ts-expect-error options set to undefined, as JavaScript allows
        const server = create({
            errorHandler: undefined,
            notFoundHandler: undefined,
        })
        t.after(() => server.close())

        const missing = await server.inject({
            url: "/missing",
            headers: { accept: "application/json" },
        })
        equal(missing.statusCode, 404)
        equal((await readJson(missing, isErrorBody)).error, "Not Found")
    })

    test("a not-found handler set on the returned instance throws", () => {
        const server = create({})
        throws(() => server.setNotFoundHandler(async () => "late"), {
            message: /Not found handler already set/,
        })
    })
})
