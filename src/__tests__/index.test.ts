import { deepEqual, equal } from "node:assert/strict"
import { suite, test } from "node:test"
import * as api from "../index.ts"

// ---------------------------------------------------------------------------
// The public runtime surface of src/index.ts (the types are erased)
// ---------------------------------------------------------------------------

suite("index exports", () => {
    test("exports exactly the documented functions", () => {
        deepEqual(Object.keys(api).sort(), [
            "createAuthPreHandler",
            "createKeycloakVerifier",
            "createMethodNotAllowedHandler",
            "createServer",
            "defaultErrorHandler",
            "defaultFastifyOptions",
            "defaultPlugins",
            "defaultRoutes",
            "definePlugin",
            "onResponse",
            "preHandler",
        ])
        for (const [name, value] of Object.entries(api)) {
            equal(typeof value, "function", name)
        }
    })
})
