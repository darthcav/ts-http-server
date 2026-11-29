import { deepEqual, equal, ok } from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { cwd } from "node:process"
import { suite, test } from "node:test"
import type { OpenAPIV3_1 } from "openapi-types"
import defaultPlugins from "../defaults/defaultPlugins.ts"
import { withNodeEnv } from "./helpers.ts"

function getSwaggerDocument(
    plugins: ReturnType<typeof defaultPlugins>,
): OpenAPIV3_1.Document | undefined {
    const swaggerPlugin = plugins.get("@fastify/swagger")
    const specification = swaggerPlugin?.opts?.["specification"]

    if (
        specification &&
        typeof specification === "object" &&
        "document" in specification
    ) {
        return (specification as { document: OpenAPIV3_1.Document }).document
    }

    return undefined
}

suite("defaultPlugins", () => {
    const locals = {
        pkg: { name: "ts-http-server", version: "0.0.0", description: "Test" },
    }

    test("returns all plugins using default baseDir", () => {
        const plugins = defaultPlugins({ locals, docs: true })
        equal(plugins.size, 9)
        ok(plugins.has("@fastify/accepts"))
        ok(plugins.has("@fastify/view"))
        ok(plugins.has("@fastify/static"))
        ok(plugins.has("@fastify/swagger"))
        ok(plugins.has("@fastify/swagger-ui"))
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

    test("sets the OpenAPI info.version to locals.pkg.version", () => {
        const plugins = defaultPlugins({
            locals: { pkg: { name: "app", version: "1.2.3" } },
            docs: true,
        })
        equal(getSwaggerDocument(plugins)?.info.version, "1.2.3")
    })

    test("keeps the OpenAPI info.version of the document without a package version", () => {
        const plugins = defaultPlugins({ locals: {}, docs: true })
        equal(getSwaggerDocument(plugins)?.info.version, "0.0.0")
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

    test("passes pkg, the docs flag, and the production flag to the views", async () => {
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

    test("keeps /api/ public in OpenAPI when keycloakAuth is omitted", () => {
        const plugins = defaultPlugins({ locals, docs: true })
        const document = getSwaggerDocument(plugins)

        ok(document)
        equal(document.security, undefined)
        equal(document.paths?.["/api/"]?.get?.security, undefined)
        equal(document.paths?.["/api/"]?.get?.responses?.["401"], undefined)
        // The placeholder openIdConnect scheme defined in api.yaml is cleaned up
        equal(
            document.components?.securitySchemes?.["openIdConnect"],
            undefined,
        )
    })

    test("marks /api/ as OpenID Connect–protected in OpenAPI when keycloakAuth is provided", () => {
        const plugins = defaultPlugins({
            locals,
            docs: true,
            keycloakAuth: {
                url: "https://auth.example.com",
                realm: "test-realm",
                clientId: "test-client",
            },
        })
        const document = getSwaggerDocument(plugins)

        ok(document)
        equal(Array.isArray(document.security), true)
        equal(
            document.paths?.["/api/"]?.get?.security?.[0]?.["openIdConnect"]
                ?.length,
            0,
        )
        ok(document.paths?.["/api/"]?.get?.responses?.["401"])

        const scheme = document.components?.securitySchemes?.[
            "openIdConnect"
        ] as { type: string; openIdConnectUrl: string } | undefined
        ok(scheme)
        equal(scheme.type, "openIdConnect")
        ok(
            scheme.openIdConnectUrl.includes(
                "https://auth.example.com/realms/test-realm",
            ),
        )
    })

    test("keeps the path of the Keycloak URL in the OpenID Connect discovery URL", () => {
        const plugins = defaultPlugins({
            locals,
            docs: true,
            keycloakAuth: {
                url: "https://example.com/auth/",
                realm: "test-realm",
                clientId: "test-client",
            },
        })
        const scheme = getSwaggerDocument(plugins)?.components
            ?.securitySchemes?.["openIdConnect"] as
            | { openIdConnectUrl: string }
            | undefined
        equal(
            scheme?.openIdConnectUrl,
            "https://example.com/auth/realms/test-realm/.well-known/openid-configuration",
        )
    })

    test("leaves an OpenAPI document without an /api/ path untouched", (t) => {
        const keycloakAuth = {
            url: "https://auth.example.com",
            realm: "test-realm",
            clientId: "test-client",
        }
        const info = 'info: { title: Test, version: "1" }'
        for (const yaml of [
            `openapi: 3.1.0\n${info}\n`,
            `openapi: 3.1.0\n${info}\npaths:\n  /other: {}\n`,
        ]) {
            const baseDir = mkdtempSync(join(tmpdir(), "ts-http-server-api-"))
            t.after(() => rmSync(baseDir, { recursive: true, force: true }))
            mkdirSync(join(baseDir, "src", "openapi"), { recursive: true })
            writeFileSync(join(baseDir, "src", "openapi", "api.yaml"), yaml)

            const document = getSwaggerDocument(
                defaultPlugins({ locals, baseDir, docs: true, keycloakAuth }),
            )
            ok(document)
            equal(document.security, undefined)
            equal(document.components, undefined)
        }
    })
})
