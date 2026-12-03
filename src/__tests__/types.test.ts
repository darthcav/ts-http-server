import { deepEqual, equal } from "node:assert/strict"
import { suite, test } from "node:test"
import type { Assert, Equal } from "@darthcav/ts-utils/type-testing"
import type {
    FastifyInstance,
    FastifyPluginAsync,
    FastifyServerOptions,
    RouteOptions,
} from "fastify"
import { readConfig } from "../config.ts"
import type { HealthCheck, HealthStatus } from "../defaults/defaultRoutes.ts"
import defaultRoutes from "../defaults/defaultRoutes.ts"
import type { RequiredKeys } from "../defaults/routeSchemas.ts"
import { HEALTH_STATUSES, objectSchema } from "../defaults/routeSchemas.ts"
import { createMethodNotAllowedHandler } from "../handlers/methodNotAllowedHandler.ts"
import type { ServerOptions } from "../server.ts"
import type { PluginEntry, ServerLocals } from "../types.ts"
import { definePlugin } from "../utils/definePlugin.ts"

// ---------------------------------------------------------------------------
// Type-level tests: they fail `npm run typecheck`, not the test run.
// ---------------------------------------------------------------------------

suite("ServerLocals", () => {
    test("rejects a misspelled key, having no index signature", () => {
        // @ts-expect-error `pkgs` is not a ServerLocals key
        const locals: ServerLocals = { pkgs: {} }
        equal(Object.keys(locals).length, 1)
    })

    test("is readonly on the Fastify instance", () => {
        const replace = (fastify: FastifyInstance, locals: ServerLocals) => {
            // @ts-expect-error `locals` is a readonly decorator
            fastify.locals = locals
        }
        equal(typeof replace, "function")
    })
})

suite("ServerOptions", () => {
    test("keeps fastifyOptions and decorators optional", () => {
        type _Optional = Assert<
            Equal<
                Pick<ServerOptions, "fastifyOptions" | "decorators">,
                {
                    fastifyOptions?: FastifyServerOptions
                    decorators?: Iterable<readonly [string, unknown]>
                }
            >
        >
        const options: Omit<ServerOptions, "logger"> = {
            locals: {},
            plugins: new Map(),
            routes: new Map(),
        }
        equal("fastifyOptions" in options, false)
    })
})

suite("FastifyContextConfig", () => {
    test("types the auth flag of the route config as a boolean", () => {
        const handler = async (): Promise<string> => ""
        const route: RouteOptions = {
            method: "GET",
            url: "/private",
            config: { auth: true },
            handler,
        }
        const misspelled: RouteOptions = {
            method: "GET",
            url: "/private",
            // @ts-expect-error auth is a boolean, not a string
            config: { auth: "true" },
            handler,
        }
        equal(route.config?.auth, true)
        equal(misspelled.url, "/private")
    })
})

suite("readonly array parameters", () => {
    test("accept as const tables", () => {
        const methods = ["GET", "HEAD"] as const
        const healthChecks: readonly HealthCheck[] = [
            { name: "self", run: () => ({ status: "pass" }) },
        ]
        equal(typeof createMethodNotAllowedHandler(methods), "function")
        equal(defaultRoutes({ healthChecks }).has("HEALTH"), true)
    })
})

suite("readConfig", () => {
    test("takes a read-only environment", () => {
        type _Readonly = Assert<
            Equal<
                Parameters<typeof readConfig>[0],
                Readonly<Record<string, string | undefined>>
            >
        >
        const env: Readonly<Record<string, string | undefined>> = Object.freeze(
            { NODE_ENV: "test" },
        )
        equal(readConfig(env).nodeEnv, "test")
    })
})

suite("health statuses", () => {
    test("HealthStatus is the union of HEALTH_STATUSES, best to worst", () => {
        type _Union = Assert<Equal<HealthStatus, "pass" | "warn" | "fail">>
        type _Every = Assert<
            Equal<HealthStatus, (typeof HEALTH_STATUSES)[number]>
        >
        deepEqual(HEALTH_STATUSES, ["pass", "warn", "fail"])
    })
})

suite("objectSchema", () => {
    type Body = { name: string; size?: number; tags: string[] }
    const name = { type: "string" } as const

    test("RequiredKeys keeps the properties that are not optional", () => {
        type _Required = Assert<Equal<RequiredKeys<Body>, "name" | "tags">>
        type _None = Assert<Equal<RequiredKeys<{ a?: string }>, never>>
        equal(typeof objectSchema, "function")
    })

    test("builds an object schema with the required list", () => {
        const schema = objectSchema<Body>({
            title: "Body",
            required: { name: true, tags: true },
            properties: { name, size: { type: "integer" }, tags: {} },
        })
        deepEqual(schema, {
            title: "Body",
            type: "object",
            required: ["name", "tags"],
            properties: { name, size: { type: "integer" }, tags: {} },
        })
    })

    test("rejects a schema that does not match the type", () => {
        const properties = { name, size: name, tags: name }
        const schemas = [
            objectSchema<Body>({
                // @ts-expect-error `tags` is required but not listed
                required: { name: true },
                properties,
            }),
            objectSchema<Body>({
                // @ts-expect-error `size` is optional in the type
                required: { name: true, tags: true, size: true },
                properties,
            }),
            objectSchema<Body>({
                required: { name: true, tags: true },
                // @ts-expect-error `size` has no schema
                properties: { name, tags: name },
            }),
            objectSchema<Body>({
                required: { name: true, tags: true },
                // @ts-expect-error `color` is not a property of the type
                properties: { ...properties, color: name },
            }),
        ]
        equal(schemas.length, 4)
    })
})

suite("PluginEntry", () => {
    type Greeting = { greeting: string }
    const greet: FastifyPluginAsync<Greeting> = async () => {}

    test("definePlugin types the entry with the plugin's options", () => {
        const entry = definePlugin(greet, { greeting: "hello" })
        type _Typed = Assert<Equal<typeof entry, PluginEntry<Greeting>>>
        equal(entry.opts?.greeting, "hello")
    })

    test("a plugins Map holds the entries of every plugin", () => {
        const plugins = new Map<string, PluginEntry>([
            ["greet", definePlugin(greet, { greeting: "hello" })],
            ["other", definePlugin(async () => {})],
        ])
        equal(plugins.size, 2)
    })
})
