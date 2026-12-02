import type { FastifyCorsOptions } from "@fastify/cors"
import type { Logger } from "@logtape/logtape"
import type {
    FastifyPluginAsync,
    FastifyPluginCallback,
    FastifyPluginOptions,
    FastifyServerOptions,
    RouteOptions,
} from "fastify"

/**
 * A plugin entry combining a Fastify plugin function with its options,
 * stored in the plugins `Map` passed to {@link createServer}. Create it with
 * {@link definePlugin}, which checks the options against the plugin's own
 * options type.
 */
export type PluginEntry = {
    /** The Fastify plugin function to register. */
    // biome-ignore lint/suspicious/noExplicitAny: plugin opts types vary per third-party plugin; any is required for assignability
    plugin: FastifyPluginCallback<any> | FastifyPluginAsync<any>
    /** Optional options forwarded to the plugin on registration. */
    opts?: FastifyPluginOptions | undefined
}

/**
 * Configuration for Keycloak-backed JWT authentication.
 */
export type KeycloakAuthConfig = {
    /** Keycloak server base URL, e.g. `https://auth.example.com`. */
    url: string
    /** Keycloak realm name. */
    realm: string
    /**
     * Client ID registered in the realm. Used as the expected `aud` (audience)
     * claim when verifying bearer tokens, so tokens minted for other clients in
     * the same realm are rejected.
     */
    clientId: string
}

/**
 * Options of {@link createKeycloakVerifier}.
 */
export type KeycloakVerifierOptions = {
    /**
     * Logger for verification failures: failures to get or use the realm's
     * keys (an unreachable or broken JWKS endpoint) are logged at `warn`,
     * rejected tokens at `debug`. Tokens are never logged. Nothing is logged
     * when omitted.
     */
    logger?: Logger | undefined
}

/**
 * The claims of an accepted token, e.g. the payload of a JWT, as a
 * {@link TokenVerifier} returns them. Handlers read them as
 * `request.tokenClaims`.
 */
export type TokenClaims = Readonly<Record<string, unknown>>

/**
 * Async function that verifies a bearer token from the `Authorization` header.
 *
 * Return the token's claims to allow the request, or `undefined` to reject
 * it with the default 401 response. The auth hook stores the claims as
 * `request.tokenClaims`. It accepts only an object: any other value
 * (`true` included, from a JavaScript verifier) rejects the request. A
 * thrown error answers through {@link defaultErrorHandler} instead (e.g. a
 * Boom error with its own status).
 */
export type TokenVerifier = (
    authorizationHeader: string | undefined,
) => Promise<TokenClaims | undefined>

/**
 * Package metadata, e.g. the contents of `package.json`. The default routes
 * and the OpenAPI document read `name`, `version` and `description`, and
 * leave out a value that is not a string (a JavaScript caller can pass
 * anything); the views get the whole object.
 */
export type PackageMetadata = {
    /** Package name: the `serviceId` of `/health` and part of the `/api/` welcome message. */
    name?: string | undefined
    /** Package version: the `version` of `/health` and of the OpenAPI document. */
    version?: string | undefined
    /** Package description, shown in `/health` and on the home page. */
    description?: string | undefined
    /** Any other `package.json` field. */
    [key: string]: unknown
}

/**
 * Application locals decorated onto the Fastify instance and available
 * throughout the request lifecycle.
 *
 * It has no index signature, so a misspelled key (e.g. `pkgs`) does
 * not compile. Add the locals of your application by declaration merging:
 *
 * ```ts
 * declare module "@darthcav/ts-http-server" {
 *     interface ServerLocals {
 *         region: string
 *     }
 * }
 * ```
 */
export interface ServerLocals {
    /** Package metadata (e.g. contents of `package.json`). */
    pkg?: PackageMetadata | undefined
}

/**
 * Bearer-token authentication settings of {@link createServer} and
 * {@link createAuthHook}. {@link defaultPlugins} takes the same
 * object to document the protected routes in the OpenAPI document.
 */
export type AuthOptions = {
    /**
     * Picomatch glob patterns for the routes that require bearer-token
     * authentication through `verifyToken`. They are matched
     * against the route's URL pattern (e.g. `/api/users/:id`), not the
     * request path. When empty, authentication is disabled.
     *
     * Example: `["/api/**"]`
     */
    paths: readonly string[]
    /**
     * Verifies the `Authorization` header of each request to a protected
     * route, e.g. {@link createKeycloakVerifier}.
     */
    verifyToken: TokenVerifier
    /**
     * Protection-space label used in the `WWW-Authenticate` challenge (RFC 6750).
     * Typically the Keycloak realm name. Defaults to `"api"` when omitted.
     */
    realm?: string | undefined
}

/**
 * Options of {@link createServer}.
 */
export type ServerOptions = {
    /**
     * Application logger: Fastify logs under its category, and `listen`
     * errors are logged through it.
     */
    logger: Logger
    /** Application locals decorated onto the Fastify instance. */
    locals: ServerLocals
    /**
     * Bearer-token authentication. When omitted, or when `auth.paths` is
     * empty, no route requires a token.
     */
    auth?: AuthOptions | undefined
    /**
     * Maximum number of concurrent connections; the server drops new ones
     * past it (`server.maxConnections`), so idle sockets of one client cannot
     * use up the process's file descriptors. Defaults to `10000`; keep it
     * below the descriptor limit (`ulimit -n`).
     */
    maxConnections?: number | undefined
    /** Map of named plugins to register, in insertion order. */
    plugins: ReadonlyMap<string, PluginEntry>
    /** Map of named routes to register, in insertion order. */
    routes: ReadonlyMap<string, RouteOptions>
    /**
     * Map of named decorators to add to the Fastify instance, in insertion
     * order. It is iterated as given, so JavaScript callers may pass any
     * iterable of `[name, value]` pairs.
     */
    decorators?: ReadonlyMap<string, unknown> | undefined
    /** Optional Fastify server options (merged over {@link defaultFastifyOptions}). */
    fastifyOptions?: FastifyServerOptions | undefined
}

/**
 * Status indicator for a health check or the overall service, following the
 * IETF "Health Check Response Format for HTTP APIs" draft.
 *
 * - `pass` — healthy (HTTP `200`).
 * - `warn` — healthy but with concerns (HTTP `200`).
 * - `fail` — unhealthy (HTTP `503`).
 */
export type HealthStatus = "pass" | "warn" | "fail"

/**
 * Result of a single dependency health check, mapped into the `checks` object
 * of the `/health` response per the IETF Health Check Response Format. The
 * `/health` handler adds `time`, the ISO 8601 time it evaluated the checks,
 * to each result (replacing any `time` a JavaScript caller returns).
 */
export type HealthCheckResult = {
    /** Status of the checked component. */
    status: HealthStatus
    /** Unique identifier of the checked component instance. */
    componentId?: string | undefined
    /** Type of component, e.g. `datastore`, `system`, `component`. */
    componentType?: string | undefined
    /** Observed value of the measurement (e.g. a latency or count). */
    observedValue?: unknown
    /** Unit of `observedValue`, e.g. `ms`, `s`, `%`. */
    observedUnit?: string | undefined
    /**
     * Free-form output, sent to every client of `/health`: keep internal
     * details (hosts, users, connection strings) out of it.
     */
    output?: string | undefined
}

/**
 * The body of the default `GET /health` route (`application/health+json`),
 * following the IETF "Health Check Response Format for HTTP APIs" draft, with
 * the runtime environment and memory figures.
 */
export type HealthReport = {
    /**
     * Overall status: the worst of the check statuses, `pass` without
     * checks.
     */
    status: HealthStatus
    /** Version of the service (`locals.pkg.version`). */
    version?: string | undefined
    /** Release of the running build (`locals.pkg.version`). */
    releaseId?: string | undefined
    /** Name of the service (`locals.pkg.name`). */
    serviceId?: string | undefined
    /** Description of the service (`locals.pkg.description`). */
    description?: string | undefined
    /** ISO 8601 time the report was generated. */
    timestamp: string
    /** Process uptime, in seconds. */
    uptime: number
    /**
     * The check results by check name, each stamped with `time`, the
     * ISO 8601 time the checks were evaluated. Omitted without checks.
     */
    checks?:
        | Record<string, (HealthCheckResult & { time: string })[]>
        | undefined
    /** The runtime environment. */
    environment: {
        /** Node.js version. */
        nodeVersion: string
        /** Operating system platform. */
        platform: string
        /** CPU architecture. */
        arch: string
        /** Process identifier. */
        pid: number
        /** The `nodeEnv` of {@link DefaultRoutesOptions}. */
        nodeEnv: string
    }
    /** Process memory usage, in bytes. Omitted when Node.js cannot read it. */
    memory?:
        | Pick<
              NodeJS.MemoryUsage,
              "rss" | "heapTotal" | "heapUsed" | "external"
          >
        | undefined
}

/**
 * A named dependency health check evaluated by the default `/health` route.
 *
 * Checks run concurrently on every request. A check that throws is reported as
 * `fail` with the generic `output` `Check failed`, and its error is logged
 * through the request logger: error messages often name internal hosts, ports
 * or users, and `/health` is usually public. Return `{ status: "fail", output }`
 * to give clients a message of your own. The overall service `status` is
 * the worst of all check statuses (`fail` > `warn` > `pass`).
 */
export type HealthCheck = {
    /**
     * Component identifier, conventionally `componentName:measurementName`
     * (e.g. `database:responseTime`). Checks sharing a name are grouped into
     * the same array in the `checks` object.
     */
    name: string
    /**
     * Produces the check result; may be async. `signal` aborts when the
     * check outlives the `healthCheckTimeout` of {@link defaultRoutes}:
     * pass it on (e.g. to `fetch` or a database driver) so a timed-out
     * check stops.
     */
    run: (signal: AbortSignal) => HealthCheckResult | Promise<HealthCheckResult>
}

/**
 * Options accepted by the {@link defaultRoutes} function.
 */
export type DefaultRoutesOptions = {
    /**
     * Dependency health checks evaluated by the default `GET /health` route.
     * When omitted or empty, the report contains no `checks` object and the
     * service status is always `pass`.
     */
    healthChecks?: readonly HealthCheck[] | undefined
    /**
     * Milliseconds each health check may run (default `5000`). A check still
     * running then is reported as `fail` with the `output`
     * `Check timed out` and logged, so a hanging dependency cannot hold the
     * `/health` response, and the `signal` given to the check aborts. Must
     * be an integer from 1 to 2147483647.
     */
    healthCheckTimeout?: number | undefined
    /**
     * The `environment.nodeEnv` of the `/health` report. Defaults to
     * `NODE_ENV` when {@link defaultRoutes} is called, trimmed
     * (`development` when unset or empty), so the report shows the
     * environment the server started with.
     */
    nodeEnv?: string | undefined
}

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
    auth?: Pick<AuthOptions, "paths"> | undefined
    /**
     * Optional base directory whose `src/` folder holds the `views/` and
     * `public/` folders; defaults to the package's own `src/`.
     * When `views/` holds a `layout.ejs`, every view renders inside it (the
     * view's HTML is the layout's `body`).
     */
    baseDir?: string | undefined
    /**
     * Optional Keycloak configuration. When given, the OpenAPI document
     * defines the realm's `openIdConnect` security scheme, and the
     * operations of the routes that `auth.paths` protects require it.
     */
    keycloakAuth?: KeycloakAuthConfig | undefined
    /**
     * Options forwarded to `@fastify/cors`. Merged over a secure default of
     * `{ origin: false }`, which disables cross-origin requests (same-origin
     * only). To allow specific origins, set `cors: { origin: [...] }` with an
     * explicit allowlist; avoid `origin: true` (reflects every origin) in
     * production.
     */
    cors?: FastifyCorsOptions | undefined
    /**
     * Whether to register Swagger UI (`/docs`) and the OpenAPI spec endpoints.
     * They publish the full endpoint map without authentication, so they
     * default to `false` when `nodeEnv` is `production`, and to `true`
     * otherwise.
     */
    docs?: boolean | undefined
    /**
     * The runtime environment. `production` turns off the `docs` by
     * default, keeps the CSP's `upgrade-insecure-requests`, and sets the
     * views' `production` flag (which leaves runtime paths out of the home
     * page). Defaults to `NODE_ENV` when {@link defaultPlugins} is called,
     * trimmed (`development` when unset or empty).
     */
    nodeEnv?: string | undefined
}

/**
 * Fastify module augmentation that exposes {@link ServerLocals} as a
 * first-class decorator on every `FastifyInstance`, and the
 * {@link TokenClaims} of the request on every `FastifyRequest`.
 *
 * {@link createServer} registers them via `fastify.decorate(...)` and
 * `fastify.decorateRequest(...)`. The augmentation is intentional: route
 * handlers and hooks reach them as `request.server.locals` and
 * `request.tokenClaims` without casts. It applies to every Fastify
 * instance of a program that imports this package, including instances
 * `createServer` did not create, which do not have them. `locals` is
 * `readonly`: replace its fields, not the object.
 */
declare module "fastify" {
    interface FastifyInstance {
        readonly locals: ServerLocals
    }
    interface FastifyRequest {
        /**
         * The claims that `auth.verifyToken` returned for the request's
         * bearer token, set by the auth hook on the routes `auth.paths`
         * protects; `undefined` on every other route.
         */
        tokenClaims: TokenClaims | undefined
    }
}
