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
    opts?: FastifyPluginOptions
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
    logger?: Logger
}

/**
 * Async function that verifies a bearer token from the `Authorization` header.
 *
 * Return `true` to allow the request or `false` to reject it with the default
 * 401 response. A thrown error answers through {@link defaultErrorHandler}
 * instead (e.g. a Boom error with its own status).
 */
export type TokenVerifier = (
    authorizationHeader: string | undefined,
) => Promise<boolean>

/**
 * Package metadata, e.g. the contents of `package.json`. The default routes
 * and the OpenAPI document read `name`, `version` and `description`, and
 * leave out a value that is not a string (a JavaScript caller can pass
 * anything); the views get the whole object.
 */
export type PackageMetadata = {
    /** Package name: the `serviceId` of `/health` and part of the `/api/` welcome message. */
    name?: string
    /** Package version: the `version` of `/health` and of the OpenAPI document. */
    version?: string
    /** Package description, shown in `/health` and on the home page. */
    description?: string
    /** Any other `package.json` field. */
    [key: string]: unknown
}

/**
 * Application locals decorated onto the Fastify instance and available
 * throughout the request lifecycle.
 *
 * It has no index signature, so a misspelled key (e.g. `authPath`) does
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
    pkg?: PackageMetadata
    /**
     * Hostname the server binds to. Defaults to `localhost`, also when empty:
     * an empty host would bind every interface.
     */
    host?: string
    /** Port the server listens on. Defaults to `8888`. */
    port?: number
    /**
     * Maximum number of concurrent connections; the server drops new ones
     * past it (`server.maxConnections`), so idle sockets of one client cannot
     * use up the process's file descriptors. Defaults to `10000`; keep it
     * below the descriptor limit (`ulimit -n`).
     */
    maxConnections?: number
    /**
     * Picomatch glob patterns for the routes that require bearer-token
     * authentication through the `verifyToken` decorator. They are matched
     * against the route's URL pattern (e.g. `/api/users/:id`), not the
     * request path. When `undefined` or empty, authentication is disabled.
     *
     * Example: `["/api/**"]`
     */
    authPaths?: readonly string[]
    /**
     * Protection-space label used in the `WWW-Authenticate` challenge (RFC 6750).
     * Typically the Keycloak realm name. Defaults to `"api"` when omitted.
     */
    authRealm?: string
}

/**
 * Options passed to the {@link createServer} function.
 */
export type ServerOptions = {
    /**
     * Application logger: Fastify logs under its category, and `listen`
     * errors are logged through it.
     */
    logger: Logger
    /** Application locals decorated onto the Fastify instance. */
    locals: ServerLocals
    /** Map of named plugins to register. */
    plugins: Map<string, PluginEntry>
    /** Map of named routes to register. */
    routes: Map<string, RouteOptions>
    /**
     * Map of named decorators to add to the Fastify instance, in insertion
     * order. It is iterated as given, so JavaScript callers may pass any
     * iterable of `[name, value]` pairs.
     */
    decorators?: ReadonlyMap<string, unknown>
    /**
     * Token verifier registered as the `verifyToken` Fastify decorator.
     *
     * When omitted and `locals.authPaths` is set, all protected routes will
     * respond with `401 Unauthorized`.
     */
    verifyToken?: TokenVerifier
    /** Optional Fastify server options (merged over {@link defaultFastifyOptions}). */
    opts?: FastifyServerOptions
    /**
     * Optional callback invoked once the server is listening, or with the
     * error when `listen` fails (e.g. `EADDRINUSE`). `createServer` neither
     * logs that error nor exits the process when `done` is given; without
     * `done`, it logs the error at `error` level.
     */
    done?: (error?: Error) => void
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
    componentId?: string
    /** Type of component, e.g. `datastore`, `system`, `component`. */
    componentType?: string
    /** Observed value of the measurement (e.g. a latency or count). */
    observedValue?: unknown
    /** Unit of `observedValue`, e.g. `ms`, `s`, `%`. */
    observedUnit?: string
    /**
     * Free-form output, sent to every client of `/health`: keep internal
     * details (hosts, users, connection strings) out of it.
     */
    output?: string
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
    /** Produces the check result; may be async. */
    run: () => HealthCheckResult | Promise<HealthCheckResult>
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
    healthChecks?: readonly HealthCheck[]
    /**
     * Milliseconds each health check may run (default `5000`). A check still
     * running then is reported as `fail` with the `output`
     * `Check timed out` and logged, so a hanging dependency cannot hold the
     * `/health` response. The check itself is not cancelled. Must be an
     * integer from 1 to 2147483647.
     */
    healthCheckTimeout?: number
    /**
     * The `environment.nodeEnv` of the `/health` report. Defaults to
     * `NODE_ENV` when {@link defaultRoutes} is called (`development` when
     * unset or empty), so the report shows the environment the server
     * started with.
     */
    nodeEnv?: string
}

/**
 * Options accepted by the {@link defaultPlugins} function.
 */
export type DefaultPluginsOptions = {
    /**
     * Application locals. The EJS views get `locals.pkg` (with the `docs`
     * flag, and `production`, which is `true` when `NODE_ENV` is
     * `production`) as their default context, `locals.pkg.version`
     * becomes the `info.version` of the OpenAPI document, and the operations
     * of the routes that `locals.authPaths` protects get a `401` response
     * in it.
     */
    locals: ServerLocals
    /**
     * Optional base directory whose `src/` folder holds the `views/` and
     * `public/` folders; defaults to the package's own `src/`.
     * When `views/` holds a `layout.ejs`, every view renders inside it (the
     * view's HTML is the layout's `body`).
     */
    baseDir?: string
    /**
     * Optional Keycloak configuration. When given, the OpenAPI document
     * defines the realm's `openIdConnect` security scheme, and the
     * operations of the routes that `locals.authPaths` protects require it.
     */
    keycloakAuth?: KeycloakAuthConfig
    /**
     * Options forwarded to `@fastify/cors`. Merged over a secure default of
     * `{ origin: false }`, which disables cross-origin requests (same-origin
     * only). To allow specific origins, set `cors: { origin: [...] }` with an
     * explicit allowlist; avoid `origin: true` (reflects every origin) in
     * production.
     */
    cors?: FastifyCorsOptions
    /**
     * Whether to register Swagger UI (`/docs`) and the OpenAPI spec endpoints.
     * They publish the full endpoint map without authentication, so they
     * default to `false` when `NODE_ENV` is `production`, and to `true`
     * otherwise.
     */
    docs?: boolean
}

/**
 * Fastify module augmentation that exposes {@link ServerLocals} and the
 * {@link TokenVerifier} as first-class decorators on every `FastifyInstance`.
 *
 * Both are registered in {@link createServer} via `fastify.decorate(...)`. The
 * augmentation is intentional: route handlers and hooks reach them as
 * `request.server.locals` and `request.server.verifyToken` without casts.
 * It applies to every Fastify instance of a program that imports this
 * package, including instances `createServer` did not create, which do not have
 * them. `locals` is `readonly`: replace its fields, not the object.
 */
declare module "fastify" {
    interface FastifyInstance {
        readonly locals: ServerLocals
        verifyToken: TokenVerifier
    }
}
