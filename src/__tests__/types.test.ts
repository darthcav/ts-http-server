import { equal } from "node:assert/strict"
import { suite, test } from "node:test"
import type { FastifyInstance } from "fastify"
import type { LauncherLocals } from "../types.ts"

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
