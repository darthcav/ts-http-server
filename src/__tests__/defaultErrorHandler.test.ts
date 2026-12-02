import { deepEqual, equal, match, ok } from "node:assert/strict"
import { after, before, suite, test } from "node:test"
import { getDummyLogger } from "@darthcav/ts-utils"
import FastifyAccepts from "@fastify/accepts"
import { tooManyRequests, unauthorized } from "@hapi/boom"
import type { FastifyInstance, RouteOptions } from "fastify"
import { definePlugin } from "../definePlugin.ts"
import type { PluginEntry } from "../types.ts"
import {
    type ErrorBody,
    isErrorBody,
    readJson,
    startServer,
} from "./helpers.ts"

// ---------------------------------------------------------------------------
// Status codes of non-Boom errors
//
// The handler uses the error's own 4xx/5xx `statusCode` (as on Fastify's
// errors), and answers with the status reason phrase only, never the message.
// ---------------------------------------------------------------------------

/** Throws an `Error` carrying `statusCode`, as Fastify's own errors do. */
function errorWithStatus(statusCode: number, message: string): never {
    throw Object.assign(new Error(message), { statusCode })
}

const plugins = new Map<string, PluginEntry>([
    ["@fastify/accepts", definePlugin(FastifyAccepts)],
])

const routes = new Map<string, RouteOptions>([
    [
        "ECHO",
        {
            method: "POST",
            url: "/echo",
            handler: async (request, reply) => reply.send(request.body),
        },
    ],
    [
        "ERROR_499",
        {
            method: "GET",
            url: "/error-499",
            handler: async () => errorWithStatus(499, "client closed request"),
        },
    ],
    [
        "ERROR_599",
        {
            method: "GET",
            url: "/error-599",
            handler: async () =>
                errorWithStatus(599, "network connect timeout error"),
        },
    ],
    [
        "BOOM_RETRY_AFTER",
        {
            method: "GET",
            url: "/boom-retry-after",
            handler: async () => {
                const error = tooManyRequests()
                error.output.headers["Retry-After"] = "30"
                throw error
            },
        },
    ],
    [
        "BOOM_CHALLENGE",
        {
            method: "GET",
            url: "/boom-challenge",
            handler: async () => {
                throw unauthorized(null, "Basic", { realm: "files" })
            },
        },
    ],
    [
        "THROW_STRING",
        {
            method: "GET",
            url: "/throw-string",
            handler: async () => {
                throw "a string, not an Error"
            },
        },
    ],
    [
        "THROW_NUMBER",
        {
            method: "GET",
            url: "/throw-number",
            handler: async () => {
                throw 42
            },
        },
    ],
    [
        "THROW_BARE_OBJECT",
        {
            method: "GET",
            url: "/throw-bare-object",
            handler: async () => {
                // No prototype, so no toString: String() throws on it.
                throw Object.create(null)
            },
        },
    ],
    [
        "ERROR_NO_STACK",
        {
            method: "GET",
            url: "/error-no-stack",
            handler: async () => {
                const error = new Error("error without a stack")
                delete error.stack
                throw error
            },
        },
    ],
])

suite("defaultErrorHandler [HTTP]", () => {
    let base: string
    let server: FastifyInstance

    before(async () => {
        ;({ server, base } = await startServer({
            logger: getDummyLogger(),
            plugins,
            routes,
        }))
    })

    after(async () => {
        await server.close()
    })

    /** Fetches `path` asking for JSON and returns the status and body. */
    async function fetchJson(
        path: string,
        init: RequestInit = {},
    ): Promise<{ status: number; body: ErrorBody }> {
        const res = await fetch(`${base}${path}`, {
            ...init,
            headers: { accept: "application/json", ...init.headers },
        })
        return { status: res.status, body: await readJson(res, isErrorBody) }
    }

    test("an invalid JSON body → 400 Bad Request, not 500", async () => {
        const { status, body } = await fetchJson("/echo", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: "{not json",
        })
        equal(status, 400)
        equal(body.statusCode, 400)
        equal(body.error, "Bad Request")
        equal(body.message, "Bad Request")
    })

    test("an unsupported content type → 415 Unsupported Media Type", async () => {
        const { status, body } = await fetchJson("/echo", {
            method: "POST",
            headers: { "content-type": "application/x-unknown" },
            body: "x",
        })
        equal(status, 415)
        equal(body.message, "Unsupported Media Type")
    })

    test("an unknown 4xx status keeps the status with Boom's Unknown reason", async () => {
        const { status, body } = await fetchJson("/error-499")
        equal(status, 499)
        equal(body.error, "Unknown")
        equal(body.message, "Unknown")
        ok(!JSON.stringify(body).includes("client closed request"))
    })

    test("an unknown 5xx status keeps the status with Boom's Unknown reason", async () => {
        const { status, body } = await fetchJson("/error-599")
        equal(status, 599)
        equal(body.error, "Unknown")
        equal(body.message, "Unknown")
        ok(!JSON.stringify(body).includes("connect timeout"))
    })

    test("sends the headers of a Boom error", async () => {
        const res = await fetch(`${base}/boom-retry-after`, {
            headers: { accept: "application/json" },
        })
        equal(res.status, 429)
        equal(res.headers.get("retry-after"), "30")
    })

    test("sends the WWW-Authenticate challenge of a Boom 401", async () => {
        const res = await fetch(`${base}/boom-challenge`, {
            headers: { accept: "text/plain" },
        })
        equal(res.status, 401)
        equal(res.headers.get("www-authenticate"), 'Basic realm="files"')
    })

    test("sends the Boom headers with an HTML error too", async () => {
        const res = await fetch(`${base}/boom-retry-after`, {
            headers: { accept: "text/html" },
        })
        equal(res.status, 429)
        equal(res.headers.get("retry-after"), "30")
    })

    test("a thrown string → 500 with Boom's generic message only", async () => {
        const { status, body } = await fetchJson("/throw-string")
        equal(status, 500)
        deepEqual(body, {
            statusCode: 500,
            error: "Internal Server Error",
            message: "An internal server error occurred",
        })
        ok(!JSON.stringify(body).includes("not an Error"))
    })

    test("a thrown number → 500 with Boom's generic message only", async () => {
        const { status, body } = await fetchJson("/throw-number")
        equal(status, 500)
        deepEqual(body, {
            statusCode: 500,
            error: "Internal Server Error",
            message: "An internal server error occurred",
        })
    })

    test("a thrown object without toString → 500", async () => {
        const { status, body } = await fetchJson("/throw-bare-object")
        equal(status, 500)
        deepEqual(body, {
            statusCode: 500,
            error: "Internal Server Error",
            message: "An internal server error occurred",
        })
    })

    test("an HTML request without @fastify/view → plain text", async () => {
        const res = await fetch(`${base}/missing`, {
            headers: { accept: "text/html" },
        })
        equal(res.status, 404)
        match(res.headers.get("content-type") ?? "", /^text\/plain/)
        equal(await res.text(), "Not Found :: Not Found")
    })

    test("an error without a stack → 500", async () => {
        const { status, body } = await fetchJson("/error-no-stack")
        equal(status, 500)
        deepEqual(body, {
            statusCode: 500,
            error: "Internal Server Error",
            message: "An internal server error occurred",
        })
    })
})

// ---------------------------------------------------------------------------
// Without @fastify/accepts and @fastify/view
//
// createServer() always installs the handler, so it must negotiate the format
// without the plugins the caller may leave out, and never answer with the
// message of its own failure.
// ---------------------------------------------------------------------------

suite("defaultErrorHandler [HTTP] without plugins", () => {
    let base: string
    let server: FastifyInstance

    before(async () => {
        ;({ server, base } = await startServer({
            locals: {},
            plugins: new Map(),
            routes: new Map(),
        }))
    })

    after(async () => {
        await server.close()
    })

    test("Accept: application/json → the JSON body", async () => {
        const res = await fetch(`${base}/missing`, {
            headers: { accept: "application/json" },
        })
        const body = await readJson(res, isErrorBody)
        equal(res.status, 404)
        match(res.headers.get("content-type") ?? "", /application\/json/)
        equal(body.error, "Not Found")
        equal(body.message, "Not Found")
    })

    test("Accept: text/html without @fastify/view → plain text", async () => {
        const res = await fetch(`${base}/missing`, {
            headers: { accept: "text/html" },
        })
        const text = await res.text()
        equal(res.status, 404)
        match(res.headers.get("content-type") ?? "", /text\/plain/)
        equal(text, "Not Found :: Not Found")
    })

    test("Accept: text/plain → plain text", async () => {
        const res = await fetch(`${base}/missing`, {
            headers: { accept: "text/plain" },
        })
        equal(await res.text(), "Not Found :: Not Found")
        equal(res.status, 404)
    })
})
