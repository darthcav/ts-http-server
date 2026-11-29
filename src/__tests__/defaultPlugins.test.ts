import { equal, ok } from "node:assert/strict"
import { cwd, env } from "node:process"
import { suite, test } from "node:test"
import type { OpenAPIV3_1 } from "openapi-types"
import defaultPlugins from "../defaults/defaultPlugins.ts"

/**
 * Runs `fn` with `NODE_ENV` set to `value` (or unset when `undefined`), then
 * restores the previous value, so the tests don't depend on the environment
 * they run in.
 */
function withNodeEnv<T>(value: string | undefined, fn: () => T): T {
    const previous = env["NODE_ENV"]
    const set = (next: string | undefined): void => {
        if (next === undefined) {
            delete env["NODE_ENV"]
        } else {
            env["NODE_ENV"] = next
        }
    }
    set(value)
    try {
        return fn()
    } finally {
        set(previous)
    }
}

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

    test("docs default to off when NODE_ENV is production", () => {
        const plugins = withNodeEnv("production", () =>
            defaultPlugins({ locals }),
        )
        ok(!plugins.has("@fastify/swagger"))
        ok(!plugins.has("@fastify/swagger-ui"))
    })

    test("docs default to on outside production", () => {
        for (const nodeEnv of [undefined, "development"]) {
            const plugins = withNodeEnv(nodeEnv, () =>
                defaultPlugins({ locals }),
            )
            ok(plugins.has("@fastify/swagger"))
            ok(plugins.has("@fastify/swagger-ui"))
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
})
