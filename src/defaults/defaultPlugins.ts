import { readFileSync } from "node:fs"
import { join } from "node:path"
import { env } from "node:process"
import FastifyAccepts from "@fastify/accepts"
import FastifyCompress from "@fastify/compress"
import FastifyCors, { type FastifyCorsOptions } from "@fastify/cors"
import FastifyEtag, { type FastifyEtagOptions } from "@fastify/etag"
import FastifyHelmet, { type FastifyHelmetOptions } from "@fastify/helmet"
import FastifyStatic, { type FastifyStaticOptions } from "@fastify/static"
import FastifySwagger, {
    type FastifyStaticSwaggerOptions,
} from "@fastify/swagger"
import FastifySwaggerUi, {
    type FastifySwaggerUiOptions,
} from "@fastify/swagger-ui"
import FastifyView, { type FastifyViewOptions } from "@fastify/view"
import Ejs from "ejs"
import type { OpenAPIV3_1 } from "openapi-types"
import { parse } from "yaml"
import { keycloakRealmUrl } from "../auth/keycloak.ts"
import type {
    DefaultPluginsOptions,
    FSTPlugin,
    KeycloakAuthConfig,
} from "../types.ts"

/**
 * `@fastify/swagger` static-mode options for an OpenAPI 3.1 document. The
 * plugin serves any document as is, but its `StaticDocumentSpec` type only
 * admits OpenAPI 2.0 and 3.0 documents.
 */
type StaticOpenApi31SwaggerOptions = Omit<
    FastifyStaticSwaggerOptions,
    "specification"
> & {
    specification: { document: OpenAPIV3_1.Document }
}

function isOperationObject(
    operation: unknown,
): operation is OpenAPIV3_1.OperationObject {
    return (
        !!operation && typeof operation === "object" && "responses" in operation
    )
}

function configureApiDocumentAuth(
    apiDoc: OpenAPIV3_1.Document,
    keycloakAuth?: KeycloakAuthConfig,
): void {
    const apiPath = apiDoc.paths?.["/api/"]
    if (!apiPath) {
        return
    }

    if (keycloakAuth) {
        const openIdConnectUrl = `${keycloakRealmUrl(keycloakAuth)}/.well-known/openid-configuration`

        apiDoc.components ??= {}
        apiDoc.components.securitySchemes = {
            openIdConnect: {
                type: "openIdConnect",
                openIdConnectUrl,
            },
        }
        apiDoc.security = [{ openIdConnect: [] }]

        for (const operation of Object.values(apiPath)) {
            if (!isOperationObject(operation)) {
                continue
            }

            operation.security = [{ openIdConnect: [] }]
            operation.responses ??= {}
            operation.responses["401"] = {
                description: "Unauthorized",
                content: {
                    "application/json": {
                        schema: { $ref: "#/components/schemas/Error" },
                        examples: {
                            "401": { $ref: "#/components/examples/http_401" },
                        },
                    },
                },
            }
        }
        return
    }

    delete apiDoc.security
    if (apiDoc.components?.securitySchemes) {
        delete apiDoc.components.securitySchemes["openIdConnect"]
    }
    for (const operation of Object.values(apiPath)) {
        if (!isOperationObject(operation)) {
            continue
        }

        delete operation.security
        delete operation.responses?.["401"]
    }
}

/**
 * Builds the default plugin map for use with `launcher`.
 *
 * Registers: `@fastify/accepts`, `@fastify/compress`,
 * `@fastify/cors`, `@fastify/etag`, `@fastify/helmet`,
 * `@fastify/view` (EJS), `@fastify/static`, `@fastify/swagger`,
 * and `@fastify/swagger-ui`.
 *
 * Synchronously reads and resolves all `$ref` schema files from
 * `src/openapi/schemas/` before building the plugin map, so `@fastify/swagger`
 * receives a fully inlined document.
 *
 * @param opts.locals - Application locals; `locals.pkg` is exposed as the
 *   default context for every EJS view.
 * @param opts.baseDir - Optional base directory whose `src/` folder holds the
 *   `views/`, `public/` and `openapi/` folders; defaults to the package's
 *   own `src/` folder.
 * @param opts.keycloakAuth - Optional Keycloak configuration used to mark the
 *   generated `/api/` OpenAPI operations as OpenID Connect–protected.
 * @param opts.docs - Whether to register Swagger UI (`/docs`) and the OpenAPI
 *   spec endpoints. Defaults to `true` unless `NODE_ENV === "production"`, in
 *   which case it defaults to `false` so the endpoint map is not published.
 * @returns A `Map` of plugin names to plugin entries, suitable for passing as
 *   the `plugins` field of `LauncherOptions`.
 */
export default function defaultPlugins(
    opts: DefaultPluginsOptions,
): Map<string, FSTPlugin> {
    const { locals, baseDir = null } = opts
    const docs = opts.docs ?? env["NODE_ENV"] !== "production"
    const plugins = new Map<string, FSTPlugin>()
    // The package ships its views, static assets and OpenAPI document in src/
    // (see "files" in package.json). This module runs from src/defaults/ or,
    // once built, from dist/defaults/: two levels up is the package root.
    const srcDir = join(baseDir || join(import.meta.dirname, "..", ".."), "src")

    plugins.set("@fastify/accepts", {
        plugin: FastifyAccepts,
    })
    plugins.set("@fastify/compress", {
        plugin: FastifyCompress,
    })
    plugins.set("@fastify/cors", {
        plugin: FastifyCors,
        // Secure default: same-origin only. Callers opt in to cross-origin by
        // passing `cors: { origin: [...] }` with an explicit allowlist.
        opts: { origin: false, ...opts.cors } satisfies FastifyCorsOptions,
    })
    plugins.set("@fastify/etag", {
        plugin: FastifyEtag,
        opts: { algorithm: "sha1" } satisfies FastifyEtagOptions,
    })
    plugins.set("@fastify/helmet", {
        plugin: FastifyHelmet,
        opts: {
            global: true,
            contentSecurityPolicy: {
                directives: {
                    connectSrc: ["'self'", "https://cdn.jsdelivr.net/"],
                    fontSrc: [
                        "'self'",
                        "https://fonts.googleapis.com/",
                        "https://fonts.gstatic.com/",
                    ],
                    // No `'unsafe-inline'`: app routes only load external
                    // scripts (by host). Swagger UI carries its own relaxed
                    // CSP, scoped to `/docs` via the swagger-ui `staticCSP`
                    // option, so the global policy stays strict.
                    scriptSrc: ["'self'", "https://cdn.jsdelivr.net/"],
                },
            },
            hsts: {
                maxAge: 31536000,
                includeSubDomains: true,
            },
        } satisfies FastifyHelmetOptions,
    })
    plugins.set("@fastify/view", {
        plugin: FastifyView,
        opts: {
            engine: { ejs: Ejs },
            root: join(srcDir, "views"),
            defaultContext: { pkg: locals.pkg },
        } satisfies FastifyViewOptions,
    })
    plugins.set("@fastify/static", {
        plugin: FastifyStatic,
        opts: {
            root: join(srcDir, "public"),
            prefix: "/",
        } satisfies FastifyStaticOptions,
    })
    // Swagger UI (`/docs`) and the OpenAPI spec publish the full endpoint map
    // and are reachable unauthenticated, so they are only registered when
    // `docs` is enabled (off by default in production).
    if (docs) {
        const apiDoc = parse(
            readFileSync(join(srcDir, "openapi", "api.yaml"), "utf8"),
        ) as OpenAPIV3_1.Document
        const schemas = apiDoc.components?.schemas
        if (schemas) {
            for (const key of Object.keys(schemas)) {
                const schema = schemas[key]
                if (schema && "$ref" in schema) {
                    const refPath = join(
                        srcDir,
                        "openapi",
                        (schema as { $ref: string }).$ref,
                    )
                    schemas[key] = parse(
                        readFileSync(refPath, "utf8"),
                    ) as OpenAPIV3_1.SchemaObject
                }
            }
        }
        configureApiDocumentAuth(apiDoc, opts.keycloakAuth)

        plugins.set("@fastify/swagger", {
            plugin: FastifySwagger,
            opts: {
                mode: "static",
                specification: { document: apiDoc },
            } satisfies StaticOpenApi31SwaggerOptions,
        })
        plugins.set("@fastify/swagger-ui", {
            plugin: FastifySwaggerUi,
            opts: {
                routePrefix: "/docs",
                // Emit a self-contained CSP on the `/docs` routes only (this
                // hook is encapsulated to the route prefix). Swagger UI loads
                // its scripts as static files, so `script-src 'self'` suffices
                // and the global policy no longer needs `'unsafe-inline'`.
                staticCSP: true,
                uiConfig: {
                    deepLinking: true,
                    docExpansion: "list",
                    dom_id: "#swagger-ui",
                    // Swagger UI's own layout without the top bar, which the
                    // StandaloneLayout default of @fastify/swagger-ui adds.
                    layout: "BaseLayout",
                    tryItOutEnabled: false,
                },
            } satisfies FastifySwaggerUiOptions,
        })
    }

    return plugins
}
