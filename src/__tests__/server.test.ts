import { equal, match, ok } from "node:assert/strict"
import { createServer as createNetServer, type Server } from "node:net"
import { after, before, suite, test } from "node:test"
import { getDummyLogger } from "@darthcav/ts-utils"
import { isBoolean } from "@darthcav/ts-utils/core"
import FastifyAccepts from "@fastify/accepts"
import FastifyHelmet from "@fastify/helmet"
import { badRequest, internal } from "@hapi/boom"
import type { FastifyInstance, RouteOptions } from "fastify"
import { definePlugin } from "../definePlugin.ts"
import { createServer } from "../server.ts"
import type { PluginEntry } from "../types.ts"
import { isErrorBody, portOf, readJson, shape, startServer } from "./helpers.ts"

/** The JSON body of the test routes. */
const isOkBody = shape<{ ok: boolean }>({ ok: isBoolean })

// ---------------------------------------------------------------------------
// Minimal test logger (no real I/O)
// ---------------------------------------------------------------------------

const testLogger = getDummyLogger()

// ---------------------------------------------------------------------------
// Minimal plugins and routes (no EJS/static required)
// ---------------------------------------------------------------------------

const plugins = new Map<string, PluginEntry>([
    ["@fastify/accepts", definePlugin(FastifyAccepts)],
])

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

    test("GET Chromium DevTools probe → 204 empty (no 404 log)", async () => {
        for (const query of ["", "?v=1"]) {
            const res = await fetch(
                `${base}/.well-known/appspecific/com.chrome.devtools.json${query}`,
            )
            equal(res.status, 204, query)
            equal(await res.text(), "")
        }
    })

    test("GET /error → 500 JSON with generic message (no leak)", async () => {
        const res = await fetch(`${base}/error`, {
            headers: { accept: "application/json" },
        })
        equal(res.status, 500)
        const body = await readJson(res, isErrorBody)
        equal(body.statusCode, 500)
        equal(body.message, "Internal Server Error")
        // The thrown error's message must never reach the client.
        ok(!JSON.stringify(body).includes("test server error"))
    })

    test("GET /error → 500 plain text with generic message (no leak)", async () => {
        const res = await fetch(`${base}/error`, {
            headers: { accept: "text/plain" },
        })
        equal(res.status, 500)
        const text = await res.text()
        ok(text.includes("Internal Server Error"))
        ok(!text.includes("test server error"))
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
        equal(body.message, "Internal Server Error")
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
    // every route added after it loads. skip-override hooks the root scope.
    const tagRoutes = async (instance: FastifyInstance): Promise<void> => {
        instance.addHook("onRoute", (routeOptions) => {
            routeOptions.onRequest = async (_request, reply) => {
                reply.header("x-tagged", "yes")
            }
        })
    }
    Object.defineProperty(tagRoutes, Symbol.for("skip-override"), {
        value: true,
    })

    before(async () => {
        ;({ server, base } = await startServer({
            logger: testLogger,
            locals: { maxConnections: 100 },
            plugins: new Map<string, PluginEntry>([
                ["@fastify/accepts", definePlugin(FastifyAccepts)],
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

    test("caps the connections at locals.maxConnections", () => {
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
// Empty host suite
// ---------------------------------------------------------------------------

suite("createServer empty host [HTTP]", () => {
    let server: FastifyInstance

    before(async () => {
        ;({ server } = await startServer({
            logger: testLogger,
            locals: { host: "" },
            plugins,
            routes,
        }))
    })

    after(async () => {
        await server.close()
    })

    test("listens on localhost, not on every interface", () => {
        const address = server.server.address()
        ok(address !== null && typeof address === "object")
        ok(
            ["127.0.0.1", "::1"].includes(address.address),
            `bound to ${address.address}`,
        )
    })
})

// ---------------------------------------------------------------------------
// Listen failure suite
// ---------------------------------------------------------------------------

/** Listens on `port` of 127.0.0.1, or gives up when it is already taken. */
async function holdPort(port: number): Promise<Server> {
    const blocker = createNetServer()
    await new Promise<void>((resolve) => {
        blocker.once("error", () => resolve())
        blocker.listen(port, "127.0.0.1", () => resolve())
    })
    return blocker
}

suite("createServer listen failure", () => {
    test("passes the error to done, without logging, when the default port 8888 is taken", async (t) => {
        // Hold port 8888, unless another process already does: either way the
        // server, which listens on 8888 when locals has no port, cannot.
        const blocker = await holdPort(8888)
        t.after(() => blocker.close(() => undefined))

        const logger = getDummyLogger()
        const logError = t.mock.method(logger, "error")

        const { server, error } = await new Promise<{
            server: FastifyInstance
            error: Error | undefined
        }>((resolve) => {
            const server = createServer({
                logger,
                locals: { host: "127.0.0.1" },
                plugins: new Map(),
                routes: new Map(),
                done: (error) => resolve({ server, error }),
            })
        })
        t.after(() => server.close())

        match(error?.message ?? "", /EADDRINUSE.*8888/)
        equal(logError.mock.callCount(), 0)
    })

    test("logs the error when done is omitted", async (t) => {
        const blocker = await holdPort(0)
        t.after(() => blocker.close(() => undefined))

        const logger = getDummyLogger()
        const logged = new Promise<readonly unknown[]>((resolve) => {
            t.mock.method(logger, "error", (...args: unknown[]) =>
                resolve(args),
            )
        })

        const server = createServer({
            logger,
            locals: { host: "127.0.0.1", port: portOf(blocker) },
            plugins: new Map(),
            routes: new Map(),
        })
        t.after(() => server.close())

        // A tagged template call: the message is the first substitution.
        const args = await logged
        match(String(args[1]), /EADDRINUSE/)
    })
})
