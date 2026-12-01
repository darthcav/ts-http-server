import { equal, match, ok } from "node:assert/strict"
import { after, before, suite, test } from "node:test"
import { getDummyLogger } from "@darthcav/ts-utils"
import { isString } from "@darthcav/ts-utils/core"
import type { FastifyInstance } from "fastify"
import defaultPlugins from "../defaults/defaultPlugins.ts"
import defaultRoutes from "../defaults/defaultRoutes.ts"
import { getRaw, readJson, shape, startServer } from "./helpers.ts"

/** The fields of the OpenAPI document the tests read. */
const isOpenApiBody = shape<{ openapi: string }>({ openapi: isString })

// ---------------------------------------------------------------------------
// Swagger UI asset serving suite
//
// `@fastify/swagger-ui` serves its bundled assets under `<routePrefix>/static`
// through its own nested `@fastify/static` instance, which can differ from the
// top-level one (e.g. 10.x under swagger-ui while the app uses 11.x), so these
// tests guard the docs routes against a regression in that copy.
// ---------------------------------------------------------------------------

suite("Swagger UI [HTTP]", () => {
    const testLogger = getDummyLogger()

    const locals = {
        pkg: { name: "ts-http-server", version: "0.0.0", description: "Test" },
    }

    let base: string
    let port: number
    let server: FastifyInstance

    before(async () => {
        // docs: true so the /docs routes are registered whatever NODE_ENV is
        // (production would otherwise disable them).
        const plugins = defaultPlugins({ locals, docs: true })
        ;({ server, port, base } = await startServer({
            logger: testLogger,
            locals,
            plugins,
            routes: defaultRoutes(),
        }))
    })

    after(async () => {
        await server.close()
    })

    test("serves the bundled Swagger UI assets under /docs/static", async () => {
        const assets = [
            ["/docs/static/swagger-ui.css", /text\/css/],
            ["/docs/static/swagger-ui-bundle.js", /javascript/],
            ["/docs/static/swagger-ui-standalone-preset.js", /javascript/],
            ["/docs/static/swagger-initializer.js", /javascript/],
        ] as const

        for (const [path, contentType] of assets) {
            const res = await fetch(`${base}${path}`)
            const body = await res.text()
            equal(res.status, 200, `${path} should be served`)
            match(res.headers.get("content-type") ?? "", contentType)
            ok(body.length > 0)
        }
    })

    test("configures Swagger UI with the BaseLayout (no top bar)", async () => {
        const res = await fetch(`${base}/docs/static/swagger-initializer.js`)
        const body = await res.text()
        equal(res.status, 200)
        match(body, /"layout":\s*"BaseLayout"/)
    })

    test("serves the OpenAPI document as JSON", async () => {
        const res = await fetch(`${base}/docs/json`)
        const body = await readJson(res, isOpenApiBody)
        equal(res.status, 200)
        ok(typeof body.openapi === "string")
    })

    test("rejects path traversal out of the Swagger UI asset directory", async () => {
        // Both the plain and the percent-encoded form must be refused; the
        // latter is the non-canonical variant behind GHSA-83w8-p2f5-377r.
        // Sent unchanged: fetch would resolve the first two to /package.json.
        const paths = [
            "/docs/static/../../package.json",
            "/docs/static/%2e%2e/%2e%2e/package.json",
            "/docs/static/..%2f..%2fpackage.json",
        ]

        for (const path of paths) {
            const { status, body } = await getRaw(port, path)
            ok(status >= 400, `${path} should not be served (${status})`)
            ok(!body.includes('"@darthcav/ts-http-server"'))
        }
    })
})
