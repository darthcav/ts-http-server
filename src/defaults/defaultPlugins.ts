import { existsSync } from "node:fs"
import { join } from "node:path"
import { isRuntimeObject } from "@darthcav/ts-utils/core"
import FastifyCompress from "@fastify/compress"
import FastifyCors, { type FastifyCorsOptions } from "@fastify/cors"
import FastifyEtag from "@fastify/etag"
import FastifyHelmet from "@fastify/helmet"
import FastifyStatic from "@fastify/static"
import FastifySwagger, {
    type FastifyDynamicSwaggerOptions,
    type SwaggerTransform,
} from "@fastify/swagger"
import FastifySwaggerUi from "@fastify/swagger-ui"
import FastifyView from "@fastify/view"
import Ejs from "ejs"
import fastifyPlugin from "fastify-plugin"
import { keycloakRealmUrl } from "../auth/keycloak.ts"
import { matchAuthPaths, UNAUTHORIZED_MESSAGE } from "../hooks/authHook.ts"
import type {
    AuthOptions,
    KeycloakAuthConfig,
    PluginEntry,
    ServerLocals,
} from "../types.ts"
import { definePlugin } from "../utils/definePlugin.ts"
import omitUndefined from "../utils/omitUndefined.ts"
import packageInfo from "../utils/packageInfo.ts"
import resolveNodeEnv from "../utils/resolveNodeEnv.ts"
import { errorResponse, SHARED_SCHEMAS, shareSchemas } from "./routeSchemas.ts"

/**
 * Options accepted by the {@link defaultPlugins} function.
 */
export type DefaultPluginsOptions = {
    /**
     * Application locals. The EJS views get `locals.pkg` (with the `docs`
     * flag, and `production`, which is `true` when `nodeEnv` is
     * `production`) as their default context, `locals.pkg.version`
     * becomes the `info.version` of the OpenAPI document.
     */
    locals: ServerLocals
    /**
     * The authentication settings given to {@link createServer}; only
     * `paths` is read. The operations of the routes that `auth.paths`
     * protects get a `401` response in the OpenAPI document.
     */
    auth?: Pick<AuthOptions, "paths">
    /**
     * Optional base directory whose `src/` folder holds the `views/` and
     * `public/` folders; defaults to the package's own `src/`. It must not be
     * empty: leave it out for the default.
     * When `views/` holds a `layout.ejs`, every view renders inside it (the
     * view's HTML is the layout's `body`).
     */
    baseDir?: string
    /**
     * Optional Keycloak configuration. When given, the OpenAPI document
     * defines the realm's `openIdConnect` security scheme, and the
     * operations of the routes that `auth.paths` protects require it.
     */
    keycloakAuth?: KeycloakAuthConfig
    /**
     * Options forwarded to `@fastify/cors`. Merged over a secure default of
     * `{ origin: false }`, which disables cross-origin requests (same-origin
     * only). To allow specific origins, set `cors: { origin: [...] }` with an
     * explicit allowlist; avoid `origin: true` (reflects every origin) in
     * production. An option that a JavaScript caller sets to `undefined`
     * (e.g. `origin: undefined`) keeps the default instead of erasing it.
     */
    cors?: FastifyCorsOptions
    /**
     * Whether to register Swagger UI (`/docs`) and the OpenAPI spec endpoints.
     * They publish the full endpoint map without authentication, so they
     * default to `false` when `nodeEnv` is `production`, and to `true`
     * otherwise.
     */
    docs?: boolean
    /**
     * The runtime environment. `production` turns off the `docs` by
     * default, keeps the CSP's `upgrade-insecure-requests`, and sets the
     * views' `production` flag (which leaves runtime paths out of the home
     * page). Defaults to `NODE_ENV` when {@link defaultPlugins} is called,
     * trimmed (`development` when unset or empty).
     */
    nodeEnv?: string
}

/** The tags of the OpenAPI document, in display order. */
const API_TAGS = [
    { name: "index", description: "Operations related to the root of the API" },
    {
        name: "health",
        description: "Operations related to service health and status",
    },
]

/** Options of the `permissions-policy` plugin of {@link defaultPlugins}. */
type PermissionsPolicyOptions = { policy: string }

/**
 * Sets the `Permissions-Policy` header, which `@fastify/helmet` does not
 * set, on every response: no page of the server uses the camera, the
 * microphone or the location, so no page, or frame in it, can ask for them.
 */
// fastify-plugin: the hook applies to the routes of the whole server, not
// only to those of the plugin's scope.
const permissionsPolicy = fastifyPlugin<PermissionsPolicyOptions>(
    async (fastify, { policy }) => {
        fastify.addHook("onRequest", async (_request, reply) => {
            reply.header("permissions-policy", policy)
        })
    },
    { name: "permissions-policy", fastify: "5.x" },
)

/** An entry of the navbar menu of the views. */
type MenuItem = { name: string; title: string; href: string }

/**
 * The navbar menu of the views: the home page, and the API docs when they
 * are served. A view marks the entry named by its `menu_name` as current.
 */
function viewMenu(docs: boolean): MenuItem[] {
    const menu: MenuItem[] = [{ name: "index", title: "Home", href: "/" }]
    if (docs) {
        menu.push({ name: "docs", title: "API docs", href: "/docs/" })
    }
    return menu
}

/** The `401` response of a route that requires a bearer token. */
const UNAUTHORIZED_RESPONSE = {
    ...errorResponse(UNAUTHORIZED_MESSAGE),
    headers: {
        "WWW-Authenticate": {
            description: "The Bearer challenge (RFC 6750).",
            type: "string",
        },
    },
}

/**
 * Returns a `@fastify/swagger` `transform` that documents the bearer-token
 * check on the routes whose URL pattern matches `authPaths`, as the auth
 * hook decides: a `401` response and, when `withScheme` is set,
 * the `openIdConnect` security requirement.
 */
function documentAuth(
    authPaths: readonly string[],
    withScheme: boolean,
): SwaggerTransform {
    const isProtected = matchAuthPaths(authPaths)
    return ({ schema, url, route }) => {
        if (!isProtected(route.url)) {
            return { schema, url }
        }
        const response = isRuntimeObject(schema?.response)
            ? schema.response
            : {}
        return {
            url,
            schema: {
                ...schema,
                ...(withScheme ? { security: [{ openIdConnect: [] }] } : {}),
                response: { ...response, 401: UNAUTHORIZED_RESPONSE },
            },
        }
    }
}

/**
 * The `@fastify/swagger` options: a document built from the route schemas
 * (dynamic mode), with `info` from `locals.pkg` (`name` as the title,
 * `description`, and `version`), the
 * `HEAD` routes, and the bearer-token check of the routes that
 * `auth.paths` protects.
 */
function swaggerOptions({
    locals,
    auth,
    keycloakAuth,
}: DefaultPluginsOptions): FastifyDynamicSwaggerOptions {
    // The document describes the running server, like /health does.
    const { name, description, version } = packageInfo(locals.pkg)
    const authPaths = auth?.paths ?? []
    return {
        mode: "dynamic",
        openapi: {
            openapi: "3.1.0",
            info: {
                title: name ?? "API",
                ...omitUndefined({ description }),
                version: version ?? "0.0.0",
            },
            tags: API_TAGS,
            components: {
                // A copy, so a caller's change stays in its own options.
                schemas: structuredClone(SHARED_SCHEMAS),
                ...(keycloakAuth
                    ? {
                          securitySchemes: {
                              openIdConnect: {
                                  type: "openIdConnect",
                                  openIdConnectUrl: `${keycloakRealmUrl(keycloakAuth)}/.well-known/openid-configuration`,
                              },
                          },
                      }
                    : {}),
            },
        },
        exposeHeadRoutes: true,
        transformObject: shareSchemas,
        ...(authPaths.length > 0
            ? { transform: documentAuth(authPaths, keycloakAuth !== undefined) }
            : {}),
    }
}

/**
 * Builds the default plugin map for use with {@link createServer}, in this order:
 * `@fastify/compress` (compresses responses; decompresses
 * `gzip` and `deflate` request bodies only on routes that set
 * `decompress: {}`), `@fastify/cors` (same-origin
 * only unless `opts.cors` says otherwise), `@fastify/etag`,
 * `@fastify/helmet` (a strict global CSP: scripts, styles, and fonts from
 * the server only; `upgrade-insecure-requests` only when `opts.nodeEnv` is
 * `production`), `permissions-policy` (the `Permissions-Policy` header,
 * denying the camera, geolocation and the microphone; its `policy` option
 * holds the header value), `@fastify/view` (EJS views from `src/views/`, rendered inside
 * `layout.ejs` when the folder has one), `@fastify/static` (`src/public/`,
 * without dotfiles), and,
 * when `opts.docs` is enabled, `@fastify/swagger` and `@fastify/swagger-ui`
 * (`/docs`, with its own CSP). `@fastify/accepts` is not in the map:
 * {@link createServer} always registers it.
 *
 * With `opts.docs` enabled, `@fastify/swagger` builds the OpenAPI 3.1
 * document from the route schemas (dynamic mode), so routes added by the
 * caller appear in it too; a route with `schema: { hide: true }` is left
 * out. Its `info.version` is `locals.pkg.version` (when it is a string,
 * `0.0.0` otherwise). The operations of the routes that `opts.auth.paths`
 * protects get a `401` response, and, with `opts.keycloakAuth`, the
 * `openIdConnect` security scheme of the realm.
 *
 * Each call returns new plugin options, with its own copy of the shared
 * `components.schemas`: changing the options of one map leaves other maps,
 * and the servers built from them, as they are.
 *
 * @param opts - The plugin options; see {@link DefaultPluginsOptions}.
 * @returns A `Map` of plugin names to plugin entries, suitable for passing as
 *   the `plugins` field of {@link ServerOptions}.
 * @throws {TypeError} When `opts.baseDir` is an empty string.
 */
export default function defaultPlugins(
    opts: DefaultPluginsOptions,
): Map<string, PluginEntry> {
    const { locals, baseDir } = opts
    if (baseDir === "") {
        // Most likely an unset setting: fail instead of serving other files.
        throw new TypeError(
            "defaultPlugins() got an empty baseDir: leave it out to use the package's own views and static files",
        )
    }
    const production = resolveNodeEnv(opts.nodeEnv) === "production"
    const docs = opts.docs ?? !production
    const plugins = new Map<string, PluginEntry>()
    // The package ships its views and static assets in src/
    // (see "files" in package.json). This module runs from src/defaults/ or,
    // once built, from dist/defaults/: two levels up is the package root.
    const srcDir = join(baseDir ?? join(import.meta.dirname, "..", ".."), "src")
    const viewsDir = join(srcDir, "views")

    // Response compression stays global. Request decompression is opt-in
    // per route (`decompress: {}`): bodyLimit does not bound inflation, so
    // routes that never read a body (the CORS preflight, static files)
    // must not inflate one. Brotli and zstd, with the highest ratios, are
    // not accepted.
    plugins.set(
        "@fastify/compress",
        definePlugin(FastifyCompress, {
            globalDecompression: false,
            requestEncodings: ["gzip", "deflate"],
        }),
    )
    plugins.set(
        "@fastify/cors",
        definePlugin(FastifyCors, {
            origin: false,
            ...omitUndefined(opts.cors ?? {}),
        }),
    )
    plugins.set(
        "@fastify/etag",
        definePlugin(FastifyEtag, { algorithm: "sha1" }),
    )
    plugins.set(
        "@fastify/helmet",
        definePlugin(FastifyHelmet, {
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
        }),
    )
    plugins.set(
        "permissions-policy",
        definePlugin(permissionsPolicy, {
            policy: "camera=(), geolocation=(), microphone=()",
        }),
    )
    plugins.set(
        "@fastify/view",
        definePlugin(FastifyView, {
            engine: { ejs: Ejs },
            root: viewsDir,
            // Each view renders inside the layout, which holds the page
            // skeleton. A `baseDir` without one keeps whole-page views.
            ...(existsSync(join(viewsDir, "layout.ejs"))
                ? { layout: "layout.ejs" }
                : {}),
            // The views read `pkg` fields, so it is never undefined.
            defaultContext: {
                pkg: locals.pkg ?? {},
                docs,
                production,
                menu: viewMenu(docs),
            },
        }),
    )
    plugins.set(
        "@fastify/static",
        definePlugin(FastifyStatic, {
            root: join(srcDir, "public"),
            prefix: "/",
        }),
    )
    if (docs) {
        plugins.set(
            "@fastify/swagger",
            definePlugin(FastifySwagger, swaggerOptions(opts)),
        )
        plugins.set(
            "@fastify/swagger-ui",
            definePlugin(FastifySwaggerUi, {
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
            }),
        )
    }

    return plugins
}
