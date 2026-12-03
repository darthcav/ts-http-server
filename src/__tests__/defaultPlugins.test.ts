import { deepEqual, equal, ok, throws } from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { cwd } from "node:process"
import { suite, test } from "node:test"
import { getDummyLogger } from "@darthcav/ts-utils"
import defaultPlugins from "../defaults/defaultPlugins.ts"
import defaultRoutes from "../defaults/defaultRoutes.ts"
import { createServer } from "../server.ts"
import { sharesObject, withNodeEnv } from "./helpers.ts"

suite("defaultPlugins", () => {
    const locals = {
        pkg: { name: "ts-http-server", version: "0.0.0", description: "Test" },
    }

    test("returns all plugins using default baseDir", () => {
        const plugins = defaultPlugins({ locals, docs: true })
        deepEqual(
            [...plugins.keys()],
            [
                "@fastify/compress",
                "@fastify/cors",
                "@fastify/etag",
                "@fastify/helmet",
                "permissions-policy",
                "@fastify/view",
                "@fastify/static",
                "@fastify/swagger",
                "@fastify/swagger-ui",
            ],
        )
    })

    test("resolves views and static assets from the package's src/ by default", () => {
        const plugins = defaultPlugins({ locals, docs: false })
        const srcDir = join(import.meta.dirname, "..")
        equal(
            plugins.get("@fastify/view")?.opts?.["root"],
            join(srcDir, "views"),
        )
        equal(
            plugins.get("@fastify/static")?.opts?.["root"],
            join(srcDir, "public"),
        )
    })

    test("throws for an empty baseDir instead of using the default", () => {
        throws(() => defaultPlugins({ locals, baseDir: "" }), {
            name: "TypeError",
            message: /empty baseDir: leave it out/,
        })
    })

    test("returns all plugins using explicit baseDir", () => {
        const plugins = defaultPlugins({ locals, baseDir: cwd(), docs: true })
        equal(plugins.size, 9)
        ok(plugins.has("@fastify/view"))
        ok(plugins.has("@fastify/static"))
        ok(plugins.has("@fastify/swagger"))
        ok(plugins.has("@fastify/swagger-ui"))
    })

    test("omits Swagger UI and the OpenAPI spec when docs is false", () => {
        const plugins = defaultPlugins({ locals, docs: false })
        equal(plugins.size, 7)
        ok(!plugins.has("@fastify/swagger"))
        ok(!plugins.has("@fastify/swagger-ui"))
        // The non-docs plugins are still registered.
        ok(plugins.has("@fastify/compress"))
        ok(plugins.has("@fastify/static"))
    })

    test("docs default to off when nodeEnv is production", () => {
        const plugins = defaultPlugins({ locals, nodeEnv: "production" })
        ok(!plugins.has("@fastify/swagger"))
        ok(!plugins.has("@fastify/swagger-ui"))
    })

    test("docs default to on outside production", () => {
        for (const nodeEnv of ["development", "test"]) {
            const plugins = defaultPlugins({ locals, nodeEnv })
            ok(plugins.has("@fastify/swagger"))
            ok(plugins.has("@fastify/swagger-ui"))
        }
    })

    test("nodeEnv defaults to NODE_ENV, trimmed, when the plugins are made", async () => {
        for (const [value, docsOn] of [
            ["production", false],
            [" production ", false],
            ["development", true],
            [undefined, true],
        ] as const) {
            const plugins = await withNodeEnv(value, () =>
                defaultPlugins({ locals }),
            )
            equal(plugins.has("@fastify/swagger"), docsOn, String(value))
        }
    })

    test("renders the views inside layout.ejs when the views folder has one", (t) => {
        const layout = (opts: Parameters<typeof defaultPlugins>[0]) =>
            defaultPlugins(opts).get("@fastify/view")?.opts?.["layout"]
        equal(layout({ locals, docs: false }), "layout.ejs")

        const baseDir = mkdtempSync(join(tmpdir(), "ts-http-server-views-"))
        t.after(() => rmSync(baseDir, { recursive: true, force: true }))
        mkdirSync(join(baseDir, "src", "views"), { recursive: true })
        writeFileSync(
            join(baseDir, "src", "views", "index.ejs"),
            "<!doctype html>",
        )
        equal(layout({ locals, baseDir, docs: false }), undefined)
    })

    test("passes pkg, the docs and production flags, and the menu to the views", async () => {
        for (const nodeEnv of ["production", "development"]) {
            for (const docs of [true, false]) {
                const context = defaultPlugins({ locals, docs, nodeEnv }).get(
                    "@fastify/view",
                )?.opts?.["defaultContext"]
                deepEqual(context, {
                    pkg: locals.pkg,
                    docs,
                    production: nodeEnv === "production",
                    menu: [
                        { name: "index", title: "Home", href: "/" },
                        ...(docs
                            ? [
                                  {
                                      name: "docs",
                                      title: "API docs",
                                      href: "/docs/",
                                  },
                              ]
                            : []),
                    ],
                })
            }
        }
    })

    test("each call gets its own copy of the shared OpenAPI schemas", () => {
        const schemasOf = (): Record<string, unknown> =>
            defaultPlugins({ locals, docs: true }).get("@fastify/swagger")?.opts
                .openapi.components.schemas
        const first = schemasOf()
        first["Mine"] = { type: "string" }
        const second = schemasOf()
        deepEqual(Object.keys(second), [
            "Error",
            "HealthReport",
            "WelcomeMessage",
        ])
        equal(sharesObject(first, second), false)
        // The default routes use the same schemas in their responses.
        const routeSchemas = [...defaultRoutes().values()].map(
            ({ schema }) => schema,
        )
        equal(sharesObject(second, routeSchemas), false)
    })

    test("CORS defaults to origin: false (same-origin only)", () => {
        const plugins = defaultPlugins({ locals })
        const cors = plugins.get("@fastify/cors")
        equal(cors?.opts?.["origin"], false)
    })

    test("CORS origin is configurable via the cors option", () => {
        const allowlist = ["https://app.example.com"]
        const plugins = defaultPlugins({
            locals,
            cors: { origin: allowlist, credentials: true },
        })
        const cors = plugins.get("@fastify/cors")
        equal(cors?.opts?.["origin"], allowlist)
        equal(cors?.opts?.["credentials"], true)
    })

    test("CORS keeps origin: false for an option set to undefined", async (t) => {
        // A JavaScript caller can set an option to undefined, which the types
        // of FastifyCorsOptions reject under exactOptionalPropertyTypes.
        // @ts-expect-error an option set to undefined, as JavaScript allows
        const plugins = defaultPlugins({ locals, cors: { origin: undefined } })
        equal(plugins.get("@fastify/cors")?.opts?.["origin"], false)

        const server = createServer({
            logger: getDummyLogger(),
            locals,
            plugins,
            routes: defaultRoutes(),
        })
        t.after(() => server.close())
        const res = await server.inject({
            url: "/api/",
            headers: {
                accept: "application/json",
                origin: "https://other.example.com",
            },
        })
        equal(res.statusCode, 200)
        equal(res.headers["access-control-allow-origin"], undefined)
    })
})
