import process from "node:process"
import { notAcceptable } from "@hapi/boom"
import type { FastifyBaseLogger, RouteOptions } from "fastify"
import escapeLogText from "../escapeLogText.ts"
import { createMethodNotAllowedHandler } from "../handlers/methodNotAllowedHandler.ts"
import type {
    DefaultRoutesOptions,
    HealthCheck,
    HealthCheckResult,
    HealthStatus,
} from "../types.ts"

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

/** Returns the worse of two health statuses (`fail` > `warn` > `pass`). */
function worstStatus(a: HealthStatus, b: HealthStatus): HealthStatus {
    if (a === "fail" || b === "fail") {
        return "fail"
    }
    if (a === "warn" || b === "warn") {
        return "warn"
    }
    return "pass"
}

/**
 * Runs all dependency health checks concurrently and aggregates them into the
 * IETF `checks` object plus an overall status.
 *
 * Each check runs in isolation: a thrown error becomes a `fail` result with
 * the generic `output` `Check failed`, since its message can name internal
 * hosts or users, and is logged through `log`. The `time` field is stamped on
 * every result.
 */
async function evaluateChecks(
    healthChecks: readonly HealthCheck[],
    log: FastifyBaseLogger,
): Promise<{
    status: HealthStatus
    checks: Record<string, HealthCheckResult[]>
}> {
    const time = new Date().toISOString()
    const entries = await Promise.all(
        healthChecks.map(async (hc): Promise<[string, HealthCheckResult]> => {
            try {
                return [hc.name, { ...(await hc.run()), time }]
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
        }),
    )

    const checks: Record<string, HealthCheckResult[]> = {}
    let status: HealthStatus = "pass"
    for (const [name, result] of entries) {
        const group = checks[name] ?? []
        group.push(result)
        checks[name] = group
        status = worstStatus(status, result.status)
    }
    return { status, checks }
}

/**
 * Returns the default route map for use with {@link launcher}. The `GET`
 * routes also answer `HEAD`.
 *
 * - `GET /` — renders `index.ejs` for `text/html`, throws 406 otherwise.
 * - `DELETE|PATCH|POST|PUT|OPTIONS /` — 405 Method Not Allowed.
 * - `GET /api/` — a JSON welcome message for `application/json`, throws
 *   406 otherwise.
 * - `DELETE|PATCH|POST|PUT /api/` — 405 Method Not Allowed.
 * - `GET /health` — a health report (`application/health+json`, per the
 *   IETF "Health Check Response Format for HTTP APIs" draft). Evaluates any
 *   `opts.healthChecks` and responds `200` when the overall status is
 *   `pass`/`warn`, or `503` when it is `fail`. A check that throws is
 *   reported as `fail` with the `output` `Check failed`; its error is logged.
 * - `DELETE|PATCH|POST|PUT|OPTIONS /health` — 405 Method Not Allowed.
 *
 * Authentication is not part of the routes: {@link launcher} adds the
 * {@link createAuthPreHandler} hook when `locals.authPaths` is set.
 *
 * @param opts - Optional configuration; see {@link DefaultRoutesOptions}.
 * @returns A `Map` of route names to `RouteOptions`, suitable for passing as
 *   the `routes` field of {@link LauncherOptions}.
 */
export default function defaultRoutes(
    opts?: DefaultRoutesOptions,
): Map<string, RouteOptions> {
    const healthChecks = opts?.healthChecks ?? []
    const routes = new Map<string, RouteOptions>()

    routes.set("INDEX", {
        method: "GET",
        url: "/",
        exposeHeadRoute: true,
        handler: async (request, reply) => {
            const accept = request.accepts()
            if (accept.type(["html"]) !== "html") {
                throw notAcceptable()
            }
            return reply.type("text/html").view("index.ejs", {
                menu_name: "index",
                header: "Welcome page",
            })
        },
    })
    routes.set("INDEX_405", {
        method: ["DELETE", "PATCH", "POST", "PUT", "OPTIONS"],
        url: "/",
        handler: createMethodNotAllowedHandler(["GET", "HEAD"]),
    })
    routes.set("API_INDEX", {
        method: "GET",
        url: "/api/",
        exposeHeadRoute: true,
        handler: async (request, reply) => {
            const { locals } = request.server
            const accept = request.accepts()
            if (accept.type(["json"]) !== "json") {
                throw notAcceptable()
            }
            return reply.type("application/json").send({
                message: `Welcome to the index page of the server API :: ${locals.pkg?.["name"]}`,
            })
        },
    })
    routes.set("API_INDEX_405", {
        method: ["DELETE", "PATCH", "POST", "PUT"],
        url: "/api/",
        handler: createMethodNotAllowedHandler(["GET", "HEAD"]),
    })
    routes.set("HEALTH", {
        method: "GET",
        url: "/health",
        exposeHeadRoute: true,
        handler: async (request, reply) => {
            const { pkg } = request.server.locals
            const memory = memoryReport()
            const { status, checks } = await evaluateChecks(
                healthChecks,
                request.log,
            )
            return reply
                .type("application/health+json")
                .code(status === "fail" ? 503 : 200)
                .send({
                    status,
                    version: pkg?.["version"],
                    releaseId: pkg?.["version"],
                    serviceId: pkg?.["name"],
                    description: pkg?.["description"],
                    timestamp: new Date().toISOString(),
                    uptime: process.uptime(),
                    ...(healthChecks.length > 0 ? { checks } : {}),
                    environment: {
                        nodeVersion: process.version,
                        platform: process.platform,
                        arch: process.arch,
                        pid: process.pid,
                        nodeEnv: process.env["NODE_ENV"] ?? "development",
                    },
                    ...(memory ? { memory } : {}),
                })
        },
    })
    routes.set("HEALTH_405", {
        method: ["DELETE", "PATCH", "POST", "PUT", "OPTIONS"],
        url: "/health",
        handler: createMethodNotAllowedHandler(["GET", "HEAD"]),
    })

    return routes
}
