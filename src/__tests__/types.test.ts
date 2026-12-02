import { equal } from "node:assert/strict"
import { suite, test } from "node:test"
import type { Assert, Equal } from "@darthcav/ts-utils/type-testing"
import type {
    FastifyInstance,
    FastifyPluginAsync,
    FastifyServerOptions,
} from "fastify"
import type { HealthCheck } from "../defaults/defaultRoutes.ts"
import defaultRoutes from "../defaults/defaultRoutes.ts"
import { definePlugin } from "../definePlugin.ts"
import { createMethodNotAllowedHandler } from "../handlers/methodNotAllowedHandler.ts"
import { createAuthHook } from "../hooks/authHook.ts"
import type { ServerOptions } from "../server.ts"
import type { AuthOptions, PluginEntry, ServerLocals } from "../types.ts"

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
                    fastifyOptions?:
                        | {
                              [Key in keyof FastifyServerOptions]?:
                                  | FastifyServerOptions[Key]
                                  | undefined
                          }
                        | undefined
                    decorators?: ReadonlyMap<string, unknown> | undefined
                }
            >
        >
        // Every FastifyServerOptions fits, and so does an option set to
        // undefined, which keeps the default of defaultFastifyOptions.
        type _AcceptsFastifyOptions = Assert<
            FastifyServerOptions extends ServerOptions["fastifyOptions"]
                ? true
                : false
        >
        const timeout: number | undefined = undefined
        const fastifyOptions: ServerOptions["fastifyOptions"] = {
            requestTimeout: timeout,
        }
        equal(fastifyOptions?.requestTimeout, undefined)
        const options: Omit<ServerOptions, "logger"> = {
            locals: {},
            plugins: new Map(),
            routes: new Map(),
        }
        equal("fastifyOptions" in options, false)
    })
})

suite("readonly array parameters", () => {
    test("accept as const tables", () => {
        const authPaths = ["/api/**"] as const
        const methods = ["GET", "HEAD"] as const
        const healthChecks: readonly HealthCheck[] = [
            { name: "self", run: () => ({ status: "pass" }) },
        ]
        const auth: AuthOptions = {
            paths: authPaths,
            verifyToken: async () => undefined,
        }
        equal(typeof createAuthHook(auth), "function")
        equal(typeof createMethodNotAllowedHandler(methods), "function")
        equal(defaultRoutes({ healthChecks }).has("HEALTH"), true)
        equal(auth.paths, authPaths)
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
