import process from "node:process"
import { isRuntimeObject, isString } from "@darthcav/ts-utils/core"
import { notAcceptable } from "@hapi/boom"
import type {
    FastifyBaseLogger,
    FastifyRequest,
    FastifySchema,
    HTTPMethods,
    RouteHandlerMethod,
    RouteOptions,
} from "fastify"
import { createMethodNotAllowedHandler } from "../handlers/methodNotAllowedHandler.ts"
import acceptedType from "../utils/acceptedType.ts"
import escapeLogText from "../utils/escapeLogText.ts"
import omitUndefined from "../utils/omitUndefined.ts"
import packageInfo from "../utils/packageInfo.ts"
import resolveNodeEnv from "../utils/resolveNodeEnv.ts"
import {
    apiIndexSchema,
    HEALTH_STATUSES,
    healthSchema,
    hiddenSchema,
    methodNotAllowedSchema,
} from "./routeSchemas.ts"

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
    version?: string
    /** Release of the running build (`locals.pkg.version`). */
    releaseId?: string
    /** Name of the service (`locals.pkg.name`). */
    serviceId?: string
    /** Description of the service (`locals.pkg.description`). */
    description?: string
    /** ISO 8601 time the report was generated. */
    timestamp: string
    /** Process uptime, in seconds. */
    uptime: number
    /**
     * The check results by check name, each stamped with `time`, the
     * ISO 8601 time the checks were evaluated. Omitted without checks.
     */
    checks?: Record<string, (HealthCheckResult & { time: string })[]>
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
    memory?: Pick<
        NodeJS.MemoryUsage,
        "rss" | "heapTotal" | "heapUsed" | "external"
    >
}

/**
 * A named dependency health check evaluated by the default `/health` route.
 *
 * Checks run concurrently on every request. A check that throws is reported as
 * `fail` with the generic `output` `Check failed`, and its error is logged
 * through the request logger: error messages often name internal hosts, ports
 * or users, and `/health` is usually public. Return `{ status: "fail", output }`
 * to give clients a message of your own. A check resolving to something other
 * than a {@link HealthCheckResult} (not an object, a `status` other than
 * `pass`, `warn` or `fail`, or a `componentId`, `componentType`,
 * `observedUnit` or `output` that is not a string) is reported as `fail`
 * with the `output` `Invalid check result` and logged, so a broken check
 * cannot report the service healthy. The overall service `status` is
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
     * check outlives the `healthCheckTimeout` of {@link defaultRoutes}, and
     * only then: pass it on (e.g. to `fetch` or a database driver) so a
     * timed-out check stops.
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
    healthChecks?: readonly HealthCheck[]
    /**
     * Milliseconds each health check may run (default `5000`). A check still
     * running then is reported as `fail` with the `output`
     * `Check timed out` and logged, so a hanging dependency cannot hold the
     * `/health` response, and the `signal` given to the check aborts. Must
     * be an integer from 1 to 2147483647.
     */
    healthCheckTimeout?: number
    /**
     * The `environment.nodeEnv` of the `/health` report. Defaults to
     * `NODE_ENV` when {@link defaultRoutes} is called, trimmed
     * (`development` when unset or empty), so the report shows the
     * environment the server started with.
     */
    nodeEnv?: string
}

/**
 * Returns the memory figures of the health report, or `undefined` when
 * `process.memoryUsage()` fails, as it does with `EMFILE` once the process
 * runs out of file descriptors: the report must not fail then.
 */
function memoryReport(): HealthReport["memory"] {
    try {
        const { rss, heapTotal, heapUsed, external } = process.memoryUsage()
        return { rss, heapTotal, heapUsed, external }
    } catch {
        return undefined
    }
}

/** A check result as `/health` reports it, stamped with its evaluation time. */
type StampedHealthCheckResult = HealthCheckResult & { time: string }

/** What {@link runCheck} resolves to when a check outlives its timeout. */
const TIMED_OUT: unique symbol = Symbol("timed out")

/** Default {@link DefaultRoutesOptions.healthCheckTimeout}, in milliseconds. */
const DEFAULT_HEALTH_CHECK_TIMEOUT = 5000

/** The largest delay `setTimeout` accepts; longer ones fire at once. */
const MAX_TIMEOUT = 2_147_483_647

/** The optional string fields of a {@link HealthCheckResult}. */
const STRING_FIELDS = [
    "componentId",
    "componentType",
    "observedUnit",
    "output",
] as const

/**
 * Describes why the value a check resolved to is not a
 * {@link HealthCheckResult}, or returns `undefined` when it is one: a plain
 * object whose `status` is `pass`, `warn` or `fail`, and whose optional
 * string fields are strings when present. A JavaScript check can resolve to
 * anything, and an unknown status would otherwise rank below `pass`.
 */
function invalidResult(result: unknown): string | undefined {
    if (!isRuntimeObject(result)) {
        return "not an object"
    }
    const { status } = result
    if (!HEALTH_STATUSES.some((known) => known === status)) {
        return "no status pass, warn or fail"
    }
    const field = STRING_FIELDS.find(
        (key) => result[key] !== undefined && !isString(result[key]),
    )
    return field === undefined ? undefined : `${field} is not a string`
}

/**
 * Runs one check with a signal that aborts after `timeout` milliseconds,
 * with a `TimeoutError` `DOMException` as `AbortSignal.timeout()` would,
 * resolving {@link TIMED_OUT} then. The timer is cleared once the check
 * settles, so a finished check holds no timer and its signal never aborts.
 * Like `AbortSignal.timeout()`'s, the timer does not keep the process
 * alive. A check that throws synchronously rejects.
 */
async function runCheck(
    hc: HealthCheck,
    timeout: number,
): Promise<HealthCheckResult | typeof TIMED_OUT> {
    const controller = new AbortController()
    const timedOut = Promise.withResolvers<typeof TIMED_OUT>()
    const timer = setTimeout(() => {
        controller.abort(
            new DOMException("The check timed out", "TimeoutError"),
        )
        timedOut.resolve(TIMED_OUT)
    }, timeout).unref()
    try {
        return await Promise.race([
            Promise.try(() => hc.run(controller.signal)),
            timedOut.promise,
        ])
    } finally {
        clearTimeout(timer)
    }
}

/**
 * Runs all dependency health checks concurrently and aggregates them into the
 * IETF `checks` object plus an overall status.
 *
 * Each check runs in isolation: a thrown error becomes a `fail` result with
 * the generic `output` `Check failed`, since its message can name internal
 * hosts or users, and is logged through `log`. A check still running after
 * `timeout` milliseconds becomes a `fail` result with the `output`
 * `Check timed out`, and a check resolving to an invalid result (see
 * {@link invalidResult}) one with the `output` `Invalid check result`; both
 * are logged too. The `time` field is stamped on every result.
 */
async function evaluateChecks(
    healthChecks: readonly HealthCheck[],
    timeout: number,
    log: FastifyBaseLogger,
): Promise<{
    status: HealthStatus
    checks: Record<string, StampedHealthCheckResult[]>
}> {
    const time = new Date().toISOString()
    const entries = await Promise.all(
        healthChecks.map(
            async (hc): Promise<[string, StampedHealthCheckResult]> => {
                try {
                    const result = await runCheck(hc, timeout)
                    if (result === TIMED_OUT) {
                        log.error(
                            `Health check ${escapeLogText(hc.name)} timed out after ${timeout} ms`,
                        )
                        return [
                            hc.name,
                            { status: "fail", output: "Check timed out", time },
                        ]
                    }
                    const invalid = invalidResult(result)
                    if (invalid !== undefined) {
                        log.error(
                            `Health check ${escapeLogText(hc.name)} returned an invalid result: ${invalid}`,
                        )
                        return [
                            hc.name,
                            {
                                status: "fail",
                                output: "Invalid check result",
                                time,
                            },
                        ]
                    }
                    return [hc.name, { ...result, time }]
                } catch (error) {
                    const detail =
                        error instanceof Error
                            ? (error.stack ?? error.message)
                            : String(error)
                    log.error(
                        `Health check ${escapeLogText(hc.name)} failed: ${escapeLogText(detail)}`,
                    )
                    return [
                        hc.name,
                        { status: "fail", output: "Check failed", time },
                    ]
                }
            },
        ),
    )

    // Grouped in a Map, then copied to own properties: a check named after
    // an Object.prototype member (`constructor`, `__proto__`) must not
    // reach the prototype.
    const groups = Map.groupBy(entries, ([name]) => name)
    const checks = Object.fromEntries(
        Array.from(groups, ([name, group]) => [
            name,
            group.map(([, result]) => result),
        ]),
    )
    const status = entries.reduce<HealthStatus>(
        (worst, [, { status }]) =>
            HEALTH_STATUSES.indexOf(status) > HEALTH_STATUSES.indexOf(worst)
                ? status
                : worst,
        "pass",
    )
    return { status, checks }
}

/** The methods the default routes answer with `405 Method Not Allowed`. */
const NOT_ALLOWED: readonly HTTPMethods[] = [
    "DELETE",
    "PATCH",
    "POST",
    "PUT",
    "OPTIONS",
]

/**
 * Adds a `GET` route that also answers `HEAD`, under `name`, and a route
 * answering the other methods with `405` and `Allow: GET, HEAD`, under
 * `<name>_405`. Both are tagged `tag` in the OpenAPI document, or left out
 * of it when `tag` is `undefined`.
 */
function setGetRoute(
    routes: Map<string, RouteOptions>,
    name: string,
    url: string,
    tag: string | undefined,
    schema: FastifySchema,
    handler: RouteHandlerMethod,
): void {
    routes.set(name, {
        method: "GET",
        url,
        exposeHeadRoute: true,
        schema: structuredClone(schema),
        handler,
    })
    routes.set(`${name}_405`, {
        method: [...NOT_ALLOWED],
        url,
        schema: structuredClone(
            tag ? methodNotAllowedSchema(tag) : hiddenSchema,
        ),
        handler: createMethodNotAllowedHandler(["GET", "HEAD"]),
    })
}

/** Throws a Boom 406 unless the request accepts `type`. */
function requireType(request: FastifyRequest, type: "html" | "json"): void {
    if (acceptedType(request, [type]) !== type) {
        throw notAcceptable()
    }
}

/**
 * Returns the default route map for use with {@link createServer}. The `GET`
 * routes also answer `HEAD`, and their `DELETE`, `PATCH`, `POST`, `PUT` and
 * `OPTIONS` requests get a 405 with `Allow: GET, HEAD` (with `@fastify/cors`
 * allowing an origin, `OPTIONS` requests are its CORS preflight instead).
 * The keys of the map, the route names, are given before each route: set a
 * name to replace its route, delete it to remove the route.
 *
 * - `INDEX`: `GET /` — renders `index.ejs` for `text/html`, throws 406
 *   otherwise.
 * - `INDEX_405`: `DELETE|PATCH|POST|PUT|OPTIONS /` — 405 Method Not
 *   Allowed.
 * - `API_INDEX`: `GET /api/` — a JSON welcome message (with
 *   `locals.pkg.name` when it is a string) for `application/json`, throws
 *   406 otherwise.
 * - `API_INDEX_405`: `DELETE|PATCH|POST|PUT|OPTIONS /api/` — 405 Method
 *   Not Allowed.
 * - `HEALTH`: `GET /health` — a health report (`application/health+json`,
 *   per the IETF "Health Check Response Format for HTTP APIs" draft).
 *   Evaluates any
 *   `opts.healthChecks` and responds `200` when the overall status is
 *   `pass`/`warn`, or `503` when it is `fail`. A check that throws is
 *   reported as `fail` with the `output` `Check failed`; its error is logged.
 *   A check still running after `opts.healthCheckTimeout` (5 seconds by
 *   default) is reported as `fail` with the `output` `Check timed out`, and
 *   logged; the response does not wait for it.
 * - `HEALTH_405`: `DELETE|PATCH|POST|PUT|OPTIONS /health` — 405 Method
 *   Not Allowed.
 * - `DEVTOOLS_PROBE`:
 *   `GET /.well-known/appspecific/com.chrome.devtools.json` — an empty
 *   `204 No Content` for the workspace discovery request that Chromium
 *   DevTools sends to every origin, which would otherwise be logged as a
 *   404 error. It is left out of the OpenAPI document.
 *
 * `GET /api/` and `GET /health` answer with `Cache-Control: no-store`: their
 * bodies describe the moment of the request.
 *
 * Each call returns new routes, with their own copies of the route schemas:
 * changing a route of one map leaves other maps, and the servers built from
 * them, as they are.
 *
 * None of the routes requires a token: list the ones to protect in the
 * `authPaths` of {@link createServer} (e.g. `"/health"`), or set
 * `config: { auth: true }` on them (e.g. `HEALTH` and `HEALTH_405`), and
 * pass its `verifyToken`, which adds the {@link createAuthHook} hook.
 *
 * @param opts - Optional configuration; see {@link DefaultRoutesOptions}.
 * @throws {RangeError} When `opts.healthCheckTimeout` is not an integer
 *   from 1 to 2147483647.
 * @returns A `Map` of route names to `RouteOptions`, suitable for passing as
 *   the `routes` field of {@link ServerOptions}.
 */
export default function defaultRoutes(
    opts?: DefaultRoutesOptions,
): Map<string, RouteOptions> {
    const healthChecks = opts?.healthChecks ?? []
    const nodeEnv = resolveNodeEnv(opts?.nodeEnv)
    const healthCheckTimeout =
        opts?.healthCheckTimeout ?? DEFAULT_HEALTH_CHECK_TIMEOUT
    if (
        !Number.isInteger(healthCheckTimeout) ||
        healthCheckTimeout < 1 ||
        healthCheckTimeout > MAX_TIMEOUT
    ) {
        throw new RangeError(
            `healthCheckTimeout must be an integer number of milliseconds from 1 to ${MAX_TIMEOUT}: ${healthCheckTimeout}`,
        )
    }
    const routes = new Map<string, RouteOptions>()

    setGetRoute(
        routes,
        "INDEX",
        "/",
        undefined,
        hiddenSchema,
        async (request, reply) => {
            requireType(request, "html")
            return reply.type("text/html").view("index.ejs", {
                menu_name: "index",
                header: "Welcome page",
            })
        },
    )
    setGetRoute(
        routes,
        "API_INDEX",
        "/api/",
        "index",
        apiIndexSchema,
        async (request, reply) => {
            requireType(request, "json")
            const { name } = packageInfo(request.server.locals.pkg)
            const welcome = "Welcome to the index page of the server API"
            return reply
                .type("application/json")
                .header("cache-control", "no-store")
                .send({
                    message:
                        name === undefined ? welcome : `${welcome} :: ${name}`,
                })
        },
    )
    setGetRoute(
        routes,
        "HEALTH",
        "/health",
        "health",
        healthSchema,
        async (request, reply) => {
            const { name, version, description } = packageInfo(
                request.server.locals.pkg,
            )
            const memory = memoryReport()
            const { status, checks } = await evaluateChecks(
                healthChecks,
                healthCheckTimeout,
                request.log,
            )
            return reply
                .type("application/health+json")
                .header("cache-control", "no-store")
                .code(status === "fail" ? 503 : 200)
                .send({
                    status,
                    ...omitUndefined({
                        version,
                        releaseId: version,
                        serviceId: name,
                        description,
                    }),
                    timestamp: new Date().toISOString(),
                    uptime: process.uptime(),
                    ...(healthChecks.length > 0 ? { checks } : {}),
                    environment: {
                        nodeVersion: process.version,
                        platform: process.platform,
                        arch: process.arch,
                        pid: process.pid,
                        nodeEnv,
                    },
                    ...omitUndefined({ memory }),
                } satisfies HealthReport)
        },
    )

    // Hidden: a browser's probe, not part of the API.
    routes.set("DEVTOOLS_PROBE", {
        method: "GET",
        url: "/.well-known/appspecific/com.chrome.devtools.json",
        exposeHeadRoute: true,
        schema: structuredClone(hiddenSchema),
        handler: async (_request, reply) => reply.code(204).send(),
    })

    return routes
}
