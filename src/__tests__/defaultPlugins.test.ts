import { deepEqual, equal, ok } from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { cwd } from "node:process"
import { suite, test } from "node:test"
import defaultPlugins from "../defaults/defaultPlugins.ts"
import { withNodeEnv } from "./helpers.ts"

suite("defaultPlugins", () => {
    const locals = {
        pkg: { name: "ts-http-server", version: "0.0.0", description: "Test" },
    }

    test("returns all plugins using default baseDir", () => {
        const plugins = defaultPlugins({ locals, docs: true })
        deepEqual(
            [...plugins.keys()],
            [
                "@fastify/accepts",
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

    test("returns all plugins using explicit baseDir", () => {
        const plugins = defaultPlugins({ locals, baseDir: cwd(), docs: true })
        equal(plugins.size, 10)
        ok(plugins.has("@fastify/view"))
        ok(plugins.has("@fastify/static"))
        ok(plugins.has("@fastify/swagger"))
        ok(plugins.has("@fastify/swagger-ui"))
    })

    test("omits Swagger UI and the OpenAPI spec when docs is false", () => {
        const plugins = defaultPlugins({ locals, docs: false })
        equal(plugins.size, 8)
        ok(!plugins.has("@fastify/swagger"))
        ok(!plugins.has("@fastify/swagger-ui"))
        // The non-docs plugins are still registered.
        ok(plugins.has("@fastify/accepts"))
        ok(plugins.has("@fastify/static"))
    })

    test("docs default to off when NODE_ENV is production", async () => {
        const plugins = await withNodeEnv("production", () =>
            defaultPlugins({ locals }),
        )
        ok(!plugins.has("@fastify/swagger"))
        ok(!plugins.has("@fastify/swagger-ui"))
    })

    test("docs default to on outside production", async () => {
        for (const nodeEnv of [undefined, "development"]) {
            const plugins = await withNodeEnv(nodeEnv, () =>
                defaultPlugins({ locals }),
            )
            ok(plugins.has("@fastify/swagger"))
            ok(plugins.has("@fastify/swagger-ui"))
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
        for (const nodeEnv of ["production", "development", undefined]) {
            for (const docs of [true, false]) {
                const context = await withNodeEnv(
                    nodeEnv,
                    () =>
                        defaultPlugins({ locals, docs }).get("@fastify/view")
                            ?.opts?.["defaultContext"],
                )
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
})
