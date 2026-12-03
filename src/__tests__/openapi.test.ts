import { deepEqual, equal, ok } from "node:assert/strict"
import { after, before, suite, test } from "node:test"
import { isRuntimeObject, isString } from "@darthcav/ts-utils/core"
import type { Assert, Equal } from "@darthcav/ts-utils/type-testing"
import type { FastifyInstance, RouteOptions } from "fastify"
import type { DefaultPluginsOptions } from "../defaults/defaultPlugins.ts"
import defaultPlugins from "../defaults/defaultPlugins.ts"
import type { HealthCheckResult } from "../defaults/defaultRoutes.ts"
import defaultRoutes from "../defaults/defaultRoutes.ts"
import { shareSchemas } from "../defaults/routeSchemas.ts"
import type { ServerLocals } from "../types.ts"
import {
    isAnything,
    optional,
    readJson,
    recordOf,
    shape,
    startServer,
} from "./helpers.ts"

// ---------------------------------------------------------------------------
// The OpenAPI document that @fastify/swagger builds from the route schemas,
// read from /docs/json, and its contract with the running routes
// ---------------------------------------------------------------------------

// The parts of the document the tests read, not `OpenAPIV3_1.Document` of
// `openapi-types`: its `$ref` unions do not fit the exact `shape()` guards,
// and a type alone would not check the served JSON at run time.
type MediaType = { schema: unknown }
type ResponseObject = {
    description: string
    content?: Record<string, MediaType>
}
type Operation = {
    operationId?: string
    security?: unknown
    responses: Record<string, ResponseObject>
}
type OpenApiDocument = {
    openapi: string
    info: { title: string; version: string }
    security?: unknown
    paths: Record<string, Record<string, Operation>>
    components: {
        schemas: Record<string, unknown>
        securitySchemes?: Record<string, unknown>
    }
}

const isOperation = shape<Operation>({
    operationId: optional(isString),
    security: isAnything,
    responses: recordOf(
        shape<ResponseObject>({
            description: isString,
            content: optional(
                recordOf(shape<MediaType>({ schema: isAnything })),
            ),
        }),
    ),
})

const isOpenApiDocument = shape<OpenApiDocument>({
    openapi: isString,
    info: shape({ title: isString, version: isString }),
    security: isAnything,
    paths: recordOf(recordOf(isOperation)),
    components: shape<OpenApiDocument["components"]>({
        schemas: recordOf(isAnything),
        securitySchemes: optional(recordOf(isAnything)),
    }),
})

/** Follows `keys` through nested objects; `undefined` when one is missing. */
function at(value: unknown, ...keys: string[]): unknown {
    let current = value
    for (const key of keys) {
        if (!isRuntimeObject(current)) {
            return undefined
        }
        current = current[key]
    }
    return current
}

const pkg = { name: "ts-http-server", version: "1.2.3", description: "Test" }

/** The methods each documented path answers. */
const METHODS = [
    "delete",
    "get",
    "head",
    "options",
    "patch",
    "post",
    "put",
] as const

/**
 * Starts a server with the default plugins and routes, docs on, and a
 * verifier rejecting every token.
 */
async function serve(
    locals: ServerLocals,
    options: Omit<DefaultPluginsOptions, "locals" | "docs"> = {},
    extraRoutes: [string, RouteOptions][] = [],
): Promise<{ server: FastifyInstance; document: OpenApiDocument }> {
    const { server } = await startServer({
        locals,
        verifyToken: async () => undefined,
        plugins: defaultPlugins({ locals, docs: true, ...options }),
        routes: new Map([...defaultRoutes(), ...extraRoutes]),
    })
    const document = await readJson(
        await server.inject("/docs/json"),
        isOpenApiDocument,
    )
    return { server, document }
}

suite("OpenAPI document [HTTP]", () => {
    let server: FastifyInstance
    let document: OpenApiDocument

    before(async () => {
        ;({ server, document } = await serve({ pkg }))
    })

    after(async () => {
        await server.close()
    })

    test("is OpenAPI 3.1 with the package name, description and version", () => {
        equal(document.openapi, "3.1.0")
        deepEqual(document.info, {
            title: "ts-http-server",
            description: "Test",
            version: "1.2.3",
        })
    })

    test("documents every method of /api/ and /health, and leaves / out", () => {
        deepEqual(Object.keys(document.paths).sort(), ["/api/", "/health"])
        for (const path of Object.values(document.paths)) {
            deepEqual(Object.keys(path).sort(), [...METHODS])
        }
        equal(document.paths["/api/"]?.["get"]?.operationId, "getApiIndex")
        equal(document.paths["/health"]?.["get"]?.operationId, "getHealth")
    })

    test("shares the error, health and welcome schemas in components", () => {
        deepEqual(Object.keys(document.components.schemas).sort(), [
            "Error",
            "HealthReport",
            "WelcomeMessage",
        ])
        const schemaOf = (path: string, method: string, status: string) =>
            Object.values(
                document.paths[path]?.[method]?.responses[status]?.content ??
                    {},
            )[0]?.schema
        deepEqual(schemaOf("/health", "get", "503"), {
            $ref: "#/components/schemas/HealthReport",
        })
        deepEqual(schemaOf("/api/", "get", "200"), {
            $ref: "#/components/schemas/WelcomeMessage",
        })
        deepEqual(schemaOf("/api/", "post", "405"), {
            $ref: "#/components/schemas/Error",
        })
    })

    test("describes every HealthCheckResult field in the health report", () => {
        const fields = [
            "componentId",
            "componentType",
            "observedUnit",
            "observedValue",
            "output",
            "status",
            "time",
        ] as const
        type _AllFields = Assert<
            Equal<(typeof fields)[number], keyof HealthCheckResult | "time">
        >
        const item = at(
            document.components.schemas["HealthReport"],
            "properties",
            "checks",
            "additionalProperties",
            "items",
            "properties",
        )
        deepEqual(Object.keys(isRuntimeObject(item) ? item : {}).sort(), [
            ...fields,
        ])
        // Any JSON value: the schema gives no type.
        deepEqual(at(item, "observedValue", "type"), undefined)
        // The handler stamps every result with its time.
        deepEqual(
            at(
                document.components.schemas["HealthReport"],
                "properties",
                "checks",
                "additionalProperties",
                "items",
                "required",
            ),
            ["status", "time"],
        )
    })

    test("has the bearer security scheme but no protected operation without config.auth", () => {
        deepEqual(at(document.components.securitySchemes, "bearerAuth"), {
            type: "http",
            scheme: "bearer",
        })
        equal(document.security, undefined)
        for (const path of Object.values(document.paths)) {
            for (const operation of Object.values(path)) {
                equal(operation.security, undefined)
                equal(operation.responses["401"], undefined)
            }
        }
    })

    test("answers each documented operation with a documented status", async () => {
        for (const [url, path] of Object.entries(document.paths)) {
            for (const method of METHODS) {
                const res = await server.inject({
                    method,
                    url,
                    headers: { accept: "application/json" },
                })
                ok(
                    String(res.statusCode) in (path[method]?.responses ?? {}),
                    `${method} ${url} answered ${res.statusCode}`,
                )
            }
        }
    })
})

suite("OpenAPI document [HTTP] with auth", () => {
    test("documents the 401 and the security of the protected operations only", async (t) => {
        const { server, document } = await serve({ pkg }, {}, [
            [
                "PRIVATE",
                {
                    method: ["GET", "POST"],
                    url: "/api/private",
                    exposeHeadRoute: true,
                    config: { auth: true },
                    handler: async () => ({ reached: true }),
                },
            ],
        ])
        t.after(() => server.close())

        equal(document.security, undefined)
        const operations = document.paths["/api/private"] ?? {}
        deepEqual(Object.keys(operations).sort(), ["get", "head", "post"])
        for (const [method, operation] of Object.entries(operations)) {
            deepEqual(operation.security, [{ bearerAuth: [] }], method)
            deepEqual(
                operation.responses["401"]?.content?.["application/json"],
                { schema: { $ref: "#/components/schemas/Error" } },
                method,
            )
            // Without a token, it answers its documented 401.
            const res = await server.inject({ method, url: "/api/private" })
            equal(res.statusCode, 401, method)
        }
        for (const path of ["/api/", "/health"]) {
            for (const operation of Object.values(document.paths[path] ?? {})) {
                equal(operation.security, undefined, path)
                equal(operation.responses["401"], undefined, path)
            }
        }
    })

    test("documents the routes that authPaths protects", async (t) => {
        const locals = { pkg }
        const { server } = await startServer({
            locals,
            verifyToken: async () => undefined,
            authPaths: ["/health"],
            plugins: defaultPlugins({ locals, docs: true }),
            routes: defaultRoutes(),
        })
        t.after(() => server.close())
        const document = await readJson(
            await server.inject("/docs/json"),
            isOpenApiDocument,
        )
        const operations = Object.entries(document.paths["/health"] ?? {})
        // GET, HEAD, and the 405 route of the other methods.
        ok(operations.length > 2)
        for (const [method, operation] of operations) {
            deepEqual(operation.security, [{ bearerAuth: [] }], method)
            ok(operation.responses["401"], method)
        }
        for (const operation of Object.values(document.paths["/api/"] ?? {})) {
            equal(operation.security, undefined)
        }
    })

    test("documents the routes of the caller, keeping their own schemas", async (t) => {
        // Titled like the shared Error schema, but different: stays inline.
        const ownError = {
            title: "Error",
            type: "object",
            properties: { reason: { type: "string" } },
        }
        const { server, document } = await serve({}, {}, [
            [
                "ITEMS",
                {
                    method: "GET",
                    url: "/api/items",
                    config: { auth: true },
                    schema: {
                        response: {
                            400: {
                                description: "Bad item",
                                content: {
                                    "application/json": {
                                        schema: ownError,
                                    },
                                },
                            },
                        },
                    },
                    handler: async () => [],
                },
            ],
            [
                "NO_SCHEMA",
                {
                    method: "GET",
                    url: "/api/plain",
                    config: { auth: true },
                    handler: async () => "",
                },
            ],
            [
                "HIDDEN",
                {
                    method: "GET",
                    url: "/api/hidden",
                    config: { auth: true },
                    schema: { hide: true },
                    handler: async () => "",
                },
            ],
        ])
        t.after(() => server.close())

        const items = document.paths["/api/items"]?.["get"]?.responses
        deepEqual(
            items?.["400"]?.content?.["application/json"]?.schema,
            ownError,
        )
        ok(items?.["401"])
        ok(document.paths["/api/plain"]?.["get"]?.responses["401"])
        equal(document.paths["/api/hidden"], undefined)
    })

    test("describes the document as API 0.0.0 without a package", async (t) => {
        const { server, document } = await serve({})
        t.after(() => server.close())
        deepEqual(document.info, { title: "API", version: "0.0.0" })
    })
})

suite("shareSchemas", () => {
    test("returns a Swagger 2.0 document unchanged", () => {
        const swaggerObject = { swagger: "2.0" as const }
        equal(shareSchemas({ swaggerObject }), swaggerObject)
    })
})
