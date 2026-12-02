import process from "node:process"
import { asString } from "@darthcav/ts-utils/core"
import { notAcceptable } from "@hapi/boom"
import type {
    FastifyBaseLogger,
    FastifyRequest,
    FastifySchema,
    HTTPMethods,
    RouteHandlerMethod,
    RouteOptions,
} from "fastify"
import acceptedType from "../acceptedType.ts"
import escapeLogText from "../escapeLogText.ts"
import { createMethodNotAllowedHandler } from "../handlers/methodNotAllowedHandler.ts"
import resolveNodeEnv from "../nodeEnv.ts"
import type {
    DefaultRoutesOptions,
    HealthCheck,
    HealthCheckResult,
    HealthStatus,
} from "../types.ts"
import {
    apiIndexSchema,
    healthSchema,
    hiddenSchema,
    methodNotAllowedSchema,
} from "./routeSchemas.ts"

/**
 * Returns the memory figures of the health report, or `undefined` when
 * `process.memoryUsage()` fails, as it does with `EMFILE` once the process
 * runs out of file descriptors: the report must not fail then.
 */
function memoryReport():
    | Pick<NodeJS.MemoryUsage, "rss" | "heapTotal" | "heapUsed" | "external">
    | undefined {
    try {
        const { rss, heapTotal, heapUsed, external } = process.memoryUsage()
        return { rss, heapTotal, heapUsed, external }
    } catch {
        return undefined
    }
}

/** A check result as `/health` reports it, stamped with its evaluation time. */
type StampedHealthCheckResult = HealthCheckResult & { time: string }

/** Orders the health statuses from best to worst. */
const STATUS_RANK = {
    pass: 0,
    warn: 1,
    fail: 2,
} as const satisfies Record<HealthStatus, number>

/** What {@link runCheck} resolves to when a check outlives its timeout. */
const TIMED_OUT: unique symbol = Symbol("timed out")

/** Default {@link DefaultRoutesOptions.healthCheckTimeout}, in milliseconds. */
const DEFAULT_HEALTH_CHECK_TIMEOUT = 5000

/** The largest delay `setTimeout` accepts; longer ones fire at once. */
const MAX_TIMEOUT = 2_147_483_647

/**
 * Runs one check, resolving {@link TIMED_OUT} when it takes longer than
 * `timeout` milliseconds. A check that throws synchronously rejects.
 */
async function runCheck(
    hc: HealthCheck,
    timeout: number,
): Promise<HealthCheckResult | typeof TIMED_OUT> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        return await Promise.race([
            (async () => hc.run())(),
            new Promise<typeof TIMED_OUT>((resolve) => {
                timer = setTimeout(resolve, timeout, TIMED_OUT)
            }),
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
 * `Check timed out`, and is logged too. The `time` field is stamped on every
 * result.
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
            STATUS_RANK[status] > STATUS_RANK[worst] ? status : worst,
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
        schema,
        handler,
    })
    routes.set(`${name}_405`, {
        method: [...NOT_ALLOWED],
        url,
        schema: tag ? methodNotAllowedSchema(tag) : hiddenSchema,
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
 *
 * - `GET /` — renders `index.ejs` for `text/html`, throws 406 otherwise.
 * - `DELETE|PATCH|POST|PUT|OPTIONS /` — 405 Method Not Allowed.
 * - `GET /api/` — a JSON welcome message (with `locals.pkg.name` when it is
 *   a string) for `application/json`, throws 406 otherwise.
 * - `DELETE|PATCH|POST|PUT|OPTIONS /api/` — 405 Method Not Allowed.
 * - `GET /health` — a health report (`application/health+json`, per the
 *   IETF "Health Check Response Format for HTTP APIs" draft). Evaluates any
 *   `opts.healthChecks` and responds `200` when the overall status is
 *   `pass`/`warn`, or `503` when it is `fail`. A check that throws is
 *   reported as `fail` with the `output` `Check failed`; its error is logged.
 *   A check still running after `opts.healthCheckTimeout` (5 seconds by
 *   default) is reported as `fail` with the `output` `Check timed out`, and
 *   logged; the response does not wait for it.
 * - `DELETE|PATCH|POST|PUT|OPTIONS /health` — 405 Method Not Allowed.
 * - `GET /.well-known/appspecific/com.chrome.devtools.json` — an empty
 *   `204 No Content` for the workspace discovery request that Chromium
 *   DevTools sends to every origin, which would otherwise be logged as a
 *   404 error. It is left out of the OpenAPI document.
 *
 * `GET /api/` and `GET /health` answer with `Cache-Control: no-store`: their
 * bodies describe the moment of the request.
 *
 * Authentication is not part of the routes: {@link createServer} adds the
 * {@link createAuthHook} hook when `auth.paths` is set.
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
            const name = asString(request.server.locals.pkg?.name)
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
            const { pkg } = request.server.locals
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
                    version: asString(pkg?.version),
                    releaseId: asString(pkg?.version),
                    serviceId: asString(pkg?.name),
                    description: asString(pkg?.description),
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
                    ...(memory ? { memory } : {}),
                })
        },
    )

    // Hidden: a browser's probe, not part of the API.
    routes.set("DEVTOOLS_PROBE", {
        method: "GET",
        url: "/.well-known/appspecific/com.chrome.devtools.json",
        exposeHeadRoute: true,
        schema: hiddenSchema,
        handler: async (_request, reply) => reply.code(204).send(),
    })

    return routes
}
