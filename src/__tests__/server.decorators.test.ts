import { equal } from "node:assert/strict"
import { after, before, suite, test } from "node:test"
import { getDummyLogger } from "@darthcav/ts-utils"
import { isBoolean } from "@darthcav/ts-utils/core"
import type { FastifyInstance, RouteOptions } from "fastify"
import { createServer } from "../server.ts"
import { readJson, shape } from "./helpers.ts"

/** The JSON body of the test route. */
const isDecoratorBody = shape<{ decorated: boolean }>({ decorated: isBoolean })

// ---------------------------------------------------------------------------
// The decorators Map
// ---------------------------------------------------------------------------

suite("createServer with decorators", () => {
    const routes = new Map<string, RouteOptions>([
        [
            "DECORATED",
            {
                method: "GET",
                url: "/",
                handler: async (request) => ({
                    decorated: request.server.hasDecorator("myDecorator"),
                }),
            },
        ],
    ])

    let server: FastifyInstance

    before(async () => {
        server = createServer({
            logger: getDummyLogger(),
            locals: {},
            plugins: new Map(),
            routes,
            decorators: new Map([["myDecorator", true]]),
        })
        await server.ready()
    })

    after(async () => {
        await server.close()
    })

    test("adds each decorator to the instance", async () => {
        equal(server.hasDecorator("myDecorator"), true)
        const res = await server.inject({ url: "/" })
        equal(res.statusCode, 200)
        equal((await readJson(res, isDecoratorBody)).decorated, true)
    })
})
