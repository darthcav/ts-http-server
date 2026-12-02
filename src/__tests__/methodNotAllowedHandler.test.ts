import { deepEqual, equal } from "node:assert/strict"
import { after, before, suite, test } from "node:test"
import FastifyAccepts from "@fastify/accepts"
import type { FastifyInstance, RouteOptions } from "fastify"
import { definePlugin } from "../definePlugin.ts"
import { createMethodNotAllowedHandler } from "../handlers/methodNotAllowedHandler.ts"
import type { PluginEntry } from "../types.ts"
import { isErrorBody, readJson, startServer } from "./helpers.ts"

suite("createMethodNotAllowedHandler [HTTP]", () => {
    // Changed after the handler is created: the handler keeps its own copy.
    const methods = ["GET", "HEAD", "POST"]
    let server: FastifyInstance

    before(async () => {
        const routes = new Map<string, RouteOptions>([
            [
                "THREE",
                {
                    method: "DELETE",
                    url: "/three",
                    handler: createMethodNotAllowedHandler(methods),
                },
            ],
            [
                "ONE",
                {
                    method: "DELETE",
                    url: "/one",
                    handler: createMethodNotAllowedHandler(["GET"]),
                },
            ],
        ])
        methods.push("PUT")
        ;({ server } = await startServer({
            plugins: new Map<string, PluginEntry>([
                ["@fastify/accepts", definePlugin(FastifyAccepts)],
            ]),
            routes,
        }))
    })

    after(async () => {
        await server.close()
    })

    test("answers 405 with the Allow header and Boom's payload", async () => {
        const res = await server.inject({
            method: "DELETE",
            url: "/three",
            headers: { accept: "application/json" },
        })
        equal(res.statusCode, 405)
        // The methods it was created with, not the ones added later.
        equal(res.headers["allow"], "GET, HEAD, POST")
        deepEqual(await readJson(res, isErrorBody), {
            statusCode: 405,
            error: "Method Not Allowed",
            message: "Method Not Allowed",
        })
    })

    test("emits a single method without a separator", async () => {
        const res = await server.inject({ method: "DELETE", url: "/one" })
        equal(res.statusCode, 405)
        equal(res.headers["allow"], "GET")
    })
})
