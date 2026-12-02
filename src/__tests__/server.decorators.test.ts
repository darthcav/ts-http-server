import { equal, ok } from "node:assert/strict"
import { after, before, suite, test } from "node:test"
import { getDummyLogger } from "@darthcav/ts-utils"
import { isBoolean } from "@darthcav/ts-utils/core"
import FastifyAccepts from "@fastify/accepts"
import type { FastifyInstance, RouteOptions } from "fastify"
import { definePlugin } from "../definePlugin.ts"
import { createServer } from "../server.ts"
import type { PluginEntry } from "../types.ts"
import { readJson, shape } from "./helpers.ts"

/** The JSON body of the test routes. */
const isOkBody = shape<{ ok: boolean }>({ ok: isBoolean })

// ---------------------------------------------------------------------------
// Suite covering decorators map and done callback
// ---------------------------------------------------------------------------

suite("createServer [HTTP] with decorators and done callback", () => {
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
    ])

    let base: string
    let server: FastifyInstance
    let doneWasCalled = false

    // Resolves only through the done callback; the timeout fails the suite
    // instead of hanging it if done is never invoked.
    before(
        async () => {
            await new Promise<void>((resolve) => {
                server = createServer({
                    logger: testLogger,
                    locals: { port: 0 },
                    plugins,
                    routes,
                    decorators: new Map([["myDecorator", true]]),
                    done: () => {
                        doneWasCalled = true
                        const address = server.server.address()
                        if (address !== null && typeof address === "object") {
                            base = `http://localhost:${address.port}`
                        }
                        resolve()
                    },
                })
            })
        },
        { timeout: 10_000 },
    )

    after(async () => {
        await server.close()
    })

    test("done callback is invoked on successful listen", () => {
        ok(doneWasCalled)
    })

    test("GET / → 200 JSON with decorators registered", async () => {
        const res = await fetch(`${base}/`)
        const body = await readJson(res, isOkBody)
        equal(res.status, 200)
        equal(body.ok, true)
    })
})
