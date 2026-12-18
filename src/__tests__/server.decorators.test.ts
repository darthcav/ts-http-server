import { deepEqual, equal, throws } from "node:assert/strict"
import { after, before, suite, test } from "node:test"
import { getDummyLogger } from "@darthcav/ts-utils"
import { isBoolean } from "@darthcav/ts-utils/core"
import type { FastifyInstance, RouteOptions } from "fastify"
import { createServer } from "../server.ts"
import type { PluginEntry } from "../types.ts"
import { definePlugin } from "../utils/definePlugin.ts"
import { readJson, shape } from "./helpers.ts"

/** The JSON body of the test route. */
const isDecoratorBody = shape<{ decorated: boolean }>({ decorated: isBoolean })

// ---------------------------------------------------------------------------
// The decorators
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

// ---------------------------------------------------------------------------
// Plugins, routes and decorators from any iterable of [name, value] pairs
// ---------------------------------------------------------------------------

suite("createServer with iterables", () => {
    const route = (url: string): RouteOptions => ({
        method: "GET",
        url,
        handler: async () => ({ url }),
    })
    const loaded: string[] = []
    const plugin = (name: string): PluginEntry =>
        definePlugin(async () => {
            loaded.push(name)
        })
    const create = (
        options: Partial<Parameters<typeof createServer>[0]>,
    ): FastifyInstance =>
        createServer({
            logger: getDummyLogger(),
            locals: {},
            plugins: [],
            routes: [],
            ...options,
        })

    test("takes arrays of pairs", async (t) => {
        loaded.length = 0
        const server = create({
            plugins: [
                ["first", plugin("first")],
                ["second", plugin("second")],
            ],
            routes: [["ROOT", route("/")]],
            decorators: [["myDecorator", true]],
        })
        t.after(() => server.close())
        await server.ready()
        deepEqual(loaded, ["first", "second"])
        equal(server.hasDecorator("myDecorator"), true)
        equal((await server.inject({ url: "/" })).statusCode, 200)
    })

    test("reads a one-shot iterator once, registering every entry", async (t) => {
        loaded.length = 0
        function* plugins(): Generator<readonly [string, PluginEntry]> {
            yield ["only", plugin("only")]
        }
        const server = create({ plugins: plugins() })
        t.after(() => server.close())
        await server.ready()
        deepEqual(loaded, ["only"])
    })

    test("ignores entries added after it is called", async (t) => {
        const routes = new Map([["ROOT", route("/")]])
        const server = create({ routes })
        t.after(() => server.close())
        routes.set("LATE", route("/late"))
        await server.ready()
        equal((await server.inject({ url: "/late" })).statusCode, 404)
    })

    test("rejects a name given twice", () => {
        throws(
            () =>
                create({
                    plugins: [
                        ["twice", plugin("a")],
                        ["twice", plugin("b")],
                    ],
                }),
            {
                message:
                    'createServer() got the plugins name "twice" more than once',
            },
        )
        throws(
            () =>
                create({
                    routes: [
                        ["ROOT", route("/")],
                        ["ROOT", route("/other")],
                    ],
                }),
            {
                message:
                    'createServer() got the routes name "ROOT" more than once',
            },
        )
        throws(
            () =>
                create({
                    decorators: [
                        ["flag", true],
                        ["flag", false],
                    ],
                }),
            {
                message:
                    'createServer() got the decorators name "flag" more than once',
            },
        )
    })
})
