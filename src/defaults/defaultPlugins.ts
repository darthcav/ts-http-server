import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { env } from "node:process"
import FastifyAccepts from "@fastify/accepts"
import FastifyCompress, { type FastifyCompressOptions } from "@fastify/compress"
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
 * Builds the default plugin map for use with {@link launcher}, in this order:
 * `@fastify/accepts`, `@fastify/compress` (compresses responses; decompresses
 * `gzip` and `deflate` request bodies only on routes that set
 * `decompress: {}`), `@fastify/cors` (same-origin
 * only unless `opts.cors` says otherwise), `@fastify/etag`,
 * `@fastify/helmet` (a strict global CSP: scripts, styles, and fonts from
 * the server only; `upgrade-insecure-requests` only when `NODE_ENV` is
 * `production`), `@fastify/view` (EJS views from `src/views/`, rendered inside
 * `layout.ejs` when the folder has one), `@fastify/static` (`src/public/`,
 * without dotfiles), and,
 * when `opts.docs` is enabled, `@fastify/swagger` and `@fastify/swagger-ui`
 * (`/docs`, with its own CSP).
 *
 * With `opts.docs` enabled, it synchronously reads `src/openapi/api.yaml`,
 * sets its `info.version` to `locals.pkg.version` (when it is a string), and
 * inlines the files that the top-level `$ref`s of its `components.schemas`
 * point to, so `@fastify/swagger` receives a self-contained document.
 *
 * @param opts - The plugin options; see {@link DefaultPluginsOptions}.
 * @returns A `Map` of plugin names to plugin entries, suitable for passing as
 *   the `plugins` field of {@link LauncherOptions}.
 */
export default function defaultPlugins(
    opts: DefaultPluginsOptions,
): Map<string, FSTPlugin> {
    const { locals, baseDir = null } = opts
    const production = env["NODE_ENV"] === "production"
    const docs = opts.docs ?? !production
    const plugins = new Map<string, FSTPlugin>()
    // The package ships its views, static assets and OpenAPI document in src/
    // (see "files" in package.json). This module runs from src/defaults/ or,
    // once built, from dist/defaults/: two levels up is the package root.
    const srcDir = join(baseDir || join(import.meta.dirname, "..", ".."), "src")
    const viewsDir = join(srcDir, "views")

    plugins.set("@fastify/accepts", {
        plugin: FastifyAccepts,
    })
    plugins.set("@fastify/compress", {
        plugin: FastifyCompress,
        // Response compression stays global. Request decompression is opt-in
        // per route (`decompress: {}`): bodyLimit does not bound inflation, so
        // routes that never read a body (the CORS preflight, static files)
        // must not inflate one. Brotli and zstd, with the highest ratios, are
        // not accepted.
        opts: {
            globalDecompression: false,
            requestEncodings: ["gzip", "deflate"],
        } satisfies FastifyCompressOptions,
    })
    plugins.set("@fastify/cors", {
        plugin: FastifyCors,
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
                // The views load everything from the server (Bootstrap is
                // vendored in `src/public/vendor/`), and scripts and styles
                // only by URL, so no CDN and no `'unsafe-inline'`. Swagger UI
                // gets its own CSP (`staticCSP` below).
                directives: {
                    fontSrc: ["'self'"],
                    scriptSrc: ["'self'"],
                    styleSrc: ["'self'"],
                    // Outside production the server usually runs over plain
                    // HTTP (e.g. on a LAN address), where browsers would
                    // upgrade the page's own CSS and JS requests to HTTPS
                    // and fail to load them.
                    ...(production ? {} : { upgradeInsecureRequests: null }),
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
            root: viewsDir,
            // Each view renders inside the layout, which holds the page
            // skeleton. A `baseDir` without one keeps whole-page views.
            ...(existsSync(join(viewsDir, "layout.ejs"))
                ? { layout: "layout.ejs" }
                : {}),
            // The views read `pkg` fields, so it is never undefined.
            defaultContext: { pkg: locals.pkg ?? {}, docs, production },
        } satisfies FastifyViewOptions,
    })
    plugins.set("@fastify/static", {
        plugin: FastifyStatic,
        opts: {
            root: join(srcDir, "public"),
            prefix: "/",
        } satisfies FastifyStaticOptions,
    })
    if (docs) {
        const apiDoc = parse(
            readFileSync(join(srcDir, "openapi", "api.yaml"), "utf8"),
        ) as OpenAPIV3_1.Document
        // The document describes the running server, like /health does.
        const version = locals.pkg?.["version"]
        if (typeof version === "string") {
            apiDoc.info.version = version
        }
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
                // A CSP for the `/docs` routes only, so the global Helmet
                // policy can stay strict.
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
