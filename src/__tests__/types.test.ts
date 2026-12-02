import { equal } from "node:assert/strict"
import { suite, test } from "node:test"
import type { Assert, Equal } from "@darthcav/ts-utils/type-testing"
import type { FastifyInstance, FastifyServerOptions } from "fastify"
import defaultRoutes from "../defaults/defaultRoutes.ts"
import { createMethodNotAllowedHandler } from "../handlers/methodNotAllowedHandler.ts"
import { createAuthPreHandler } from "../hooks/authPreHandler.ts"
import type { HealthCheck, LauncherLocals, LauncherOptions } from "../types.ts"

// ---------------------------------------------------------------------------
// Type-level tests: they fail `npm run typecheck`, not the test run.
// ---------------------------------------------------------------------------

suite("LauncherLocals", () => {
    test("rejects a misspelled key, having no index signature", () => {
        // @ts-expect-error `authPath` is not a LauncherLocals key
        const locals: LauncherLocals = { authPath: ["/api/**"] }
        equal(Object.keys(locals).length, 1)
    })

    test("is readonly on the Fastify instance", () => {
        const replace = (fastify: FastifyInstance, locals: LauncherLocals) => {
            // @ts-expect-error `locals` is a readonly decorator
            fastify.locals = locals
        }
        equal(typeof replace, "function")
    })
})

suite("LauncherOptions", () => {
    test("keeps opts, decorators and done optional", () => {
        type _Optional = Assert<
            Equal<
                Pick<LauncherOptions, "opts" | "decorators" | "done">,
                {
                    opts?: FastifyServerOptions
                    decorators?: ReadonlyMap<string, unknown>
                    done?: (error?: Error) => void
                }
            >
        >
        const options: Omit<LauncherOptions, "logger"> = {
            locals: {},
            plugins: new Map(),
            routes: new Map(),
        }
        equal("opts" in options, false)
    })
})

suite("readonly array parameters", () => {
    test("accept as const tables", () => {
        const authPaths = ["/api/**"] as const
        const methods = ["GET", "HEAD"] as const
        const healthChecks: readonly HealthCheck[] = [
            { name: "self", run: () => ({ status: "pass" }) },
        ]
        const locals: LauncherLocals = { authPaths }
        equal(typeof createAuthPreHandler(authPaths), "function")
        equal(typeof createMethodNotAllowedHandler(methods), "function")
        equal(defaultRoutes({ healthChecks }).has("HEALTH"), true)
        equal(locals.authPaths, authPaths)
    })
})
