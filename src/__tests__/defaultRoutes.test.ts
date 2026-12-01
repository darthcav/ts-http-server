import { deepEqual, equal, match, ok, throws } from "node:assert/strict"
import { request as httpRequest } from "node:http"
import process from "node:process"
import { after, before, suite, test } from "node:test"
import { getDummyLogger } from "@darthcav/ts-utils"
import { configure, getLogger, type LogRecord, reset } from "@logtape/logtape"
import type { FastifyInstance, RouteOptions } from "fastify"
import defaultPlugins from "../defaults/defaultPlugins.ts"
import defaultRoutes from "../defaults/defaultRoutes.ts"
import { createAuthPreHandler } from "../hooks/authPreHandler.ts"
import type { HealthCheckResult } from "../types.ts"
import { listen, withNodeEnv } from "./helpers.ts"

// ---------------------------------------------------------------------------
// HTTP server suite
// ---------------------------------------------------------------------------

suite("defaultRoutes [HTTP]", () => {
    // ---------------------------------------------------------------------------
    // Minimal test logger (no real I/O)
    // ---------------------------------------------------------------------------
    const testLogger = getDummyLogger()

    // ---------------------------------------------------------------------------
    // Error route for 500 testing
    // ---------------------------------------------------------------------------
    function errorRoute(): Map<string, RouteOptions> {
        const routes = new Map<string, RouteOptions>()
        routes.set("ERROR_ROUTE", {
            method: "GET",
            url: "/error",
            handler: async () => {
                throw new Error("test server error")
            },
        })
        return routes
    }

    // ---------------------------------------------------------------------------
    // Full plugin + route setup (EJS views, static files, accepts negotiation)
    // ---------------------------------------------------------------------------
    const locals = {
        pkg: { name: "ts-http-server", version: "0.0.0", description: "Test" },
    }
    const routes = new Map([...defaultRoutes(), ...errorRoute()])

    const port = 19002
    const base = `http://localhost:${port}`
    let server: FastifyInstance

    before(async () => {
        const plugins = defaultPlugins({ locals })
        server = await listen({
            logger: testLogger,
            locals: { ...locals, port },
            plugins,
            routes,
        })
    })

    after(async () => {
        await server.close()
    })

    test("GET / → 200 text/html", async () => {
        const res = await fetch(`${base}/`)
        const body = await res.text()
        equal(res.status, 200)
        equal(res.statusText, "OK")
        match(res.headers.get("content-type") ?? "", /text\/html/)
        ok(body.includes("<!doctype html>"))
    })

    test("HEAD / → 200 text/html", async () => {
        const res = await fetch(`${base}/`, { method: "HEAD" })
        equal(res.status, 200)
        equal(res.statusText, "OK")
        match(res.headers.get("content-type") ?? "", /text\/html/)
    })

    test("GET / with application/json → 406 Not Acceptable (json)", async () => {
        const res = await fetch(`${base}/`, {
            headers: { accept: "application/json" },
        })
        const body = (await res.json()) as { statusCode: number; error: string }
        equal(res.status, 406)
        equal(res.statusText, "Not Acceptable")
        match(res.headers.get("content-type") ?? "", /application\/json/)
        equal(body.statusCode, 406)
        equal(body.error, "Not Acceptable")
    })

    test("POST / → 405 Method Not Allowed (html)", async () => {
        const res = await fetch(`${base}/`, { method: "POST" })
        const body = await res.text()
        equal(res.status, 405)
        equal(res.statusText, "Method Not Allowed")
        equal(res.headers.get("allow"), "GET, HEAD")
        match(res.headers.get("content-type") ?? "", /text\/html/)
        ok(body.includes("405"))
    })

    test("POST / with application/json → 405 Method Not Allowed (json)", async () => {
        const res = await fetch(`${base}/`, {
            method: "POST",
            headers: { accept: "application/json" },
        })
        const body = (await res.json()) as { statusCode: number; error: string }
        equal(res.status, 405)
        equal(res.statusText, "Method Not Allowed")
        equal(res.headers.get("allow"), "GET, HEAD")
        match(res.headers.get("content-type") ?? "", /application\/json/)
        equal(body.statusCode, 405)
        equal(body.error, "Method Not Allowed")
    })

    test("GET /missing → 404 Not Found (html)", async () => {
        const res = await fetch(`${base}/missing`)
        const body = await res.text()
        equal(res.status, 404)
        equal(res.statusText, "Not Found")
        match(res.headers.get("content-type") ?? "", /text\/html/)
        ok(body.includes("404"))
    })

    test("GET /missing with application/json → 404 Not Found (json)", async () => {
        const res = await fetch(`${base}/missing`, {
            headers: { accept: "application/json" },
        })
        const body = (await res.json()) as { statusCode: number; error: string }
        equal(res.status, 404)
        equal(res.statusText, "Not Found")
        match(res.headers.get("content-type") ?? "", /application\/json/)
        equal(body.statusCode, 404)
        equal(body.error, "Not Found")
    })

    test("GET /error → 500 Internal Server Error (html)", async () => {
        const res = await fetch(`${base}/error`)
        const body = await res.text()
        equal(res.status, 500)
        equal(res.statusText, "Internal Server Error")
        match(res.headers.get("content-type") ?? "", /text\/html/)
        ok(body.includes("500"))
    })

    test("GET /error with application/json → 500 Internal Server Error (json)", async () => {
        const res = await fetch(`${base}/error`, {
            headers: { accept: "application/json" },
        })
        const body = await res.json()
        equal(res.status, 500)
        equal(res.statusText, "Internal Server Error")
        match(res.headers.get("content-type") ?? "", /application\/json/)
        ok(body)
    })

    test("GET /favicon.ico → 200 (the browsers' default icon path)", async () => {
        const res = await fetch(`${base}/favicon.ico`)
        await res.arrayBuffer()
        equal(res.status, 200)
        match(res.headers.get("content-type") ?? "", /^image\//)
    })

    test("GET / with Referer header → 200 text/html", async () => {
        const res = await fetch(`${base}/`, {
            headers: { accept: "text/html", referer: `${base}/` },
        })
        equal(res.status, 200)
        match(res.headers.get("content-type") ?? "", /text\/html/)
    })

    test("GET / without User-Agent → 200 (covers onResponse user-agent fallback)", async () => {
        const status = await new Promise<number>((resolve, reject) => {
            const req = httpRequest(
                {
                    hostname: "localhost",
                    port,
                    path: "/",
                    method: "GET",
                    headers: { accept: "text/html" },
                },
                (res) => {
                    res.resume()
                    resolve(res.statusCode ?? 0)
                },
            )
            req.on("error", reject)
            req.end()
        })
        equal(status, 200)
    })

    test("GET /missing with text/plain → 404 plain text (Boom)", async () => {
        const res = await fetch(`${base}/missing`, {
            headers: { accept: "text/plain" },
        })
        const body = await res.text()
        equal(res.status, 404)
        match(res.headers.get("content-type") ?? "", /text\/plain/)
        ok(body.includes("Not Found"))
    })

    test("GET /api/ with application/json → 200 welcome message (auth disabled)", async () => {
        const res = await fetch(`${base}/api/`, {
            headers: { accept: "application/json" },
        })
        const body = (await res.json()) as { message: string }
        equal(res.status, 200)
        match(res.headers.get("content-type") ?? "", /application\/json/)
        ok(typeof body.message === "string")
    })

    test("GET /api/ with text/html → 406 Not Acceptable", async () => {
        const res = await fetch(`${base}/api/`, {
            headers: { accept: "text/html" },
        })
        equal(res.status, 406)
    })

    test("HEAD /api/ → 200", async () => {
        const res = await fetch(`${base}/api/`, { method: "HEAD" })
        equal(res.status, 200)
    })

    test("DELETE /api/ → 405 Method Not Allowed", async () => {
        const res = await fetch(`${base}/api/`, { method: "DELETE" })
        equal(res.status, 405)
        equal(res.headers.get("allow"), "GET, HEAD")
    })

    test("PATCH /api/ → 405 Method Not Allowed", async () => {
        const res = await fetch(`${base}/api/`, { method: "PATCH" })
        equal(res.status, 405)
        equal(res.headers.get("allow"), "GET, HEAD")
    })

    test("POST /api/ → 405 Method Not Allowed", async () => {
        const res = await fetch(`${base}/api/`, { method: "POST" })
        equal(res.status, 405)
        equal(res.headers.get("allow"), "GET, HEAD")
    })

    test("PUT /api/ → 405 Method Not Allowed", async () => {
        const res = await fetch(`${base}/api/`, { method: "PUT" })
        equal(res.status, 405)
        equal(res.headers.get("allow"), "GET, HEAD")
    })

    test("OPTIONS on /, /api/ and /health → 405 Method Not Allowed", async () => {
        for (const path of ["/", "/api/", "/health"]) {
            const res = await fetch(`${base}${path}`, { method: "OPTIONS" })
            await res.text()
            equal(res.status, 405, path)
            equal(res.headers.get("allow"), "GET, HEAD", path)
        }
    })

    test("/health, /api/ and error responses are sent with Cache-Control: no-store", async () => {
        const requests: [string, string, string][] = [
            ["GET", "/health", "*/*"],
            ["GET", "/api/", "application/json"],
            ["GET", "/api/", "text/html"], // 406
            ["GET", "/missing", "text/html"],
            ["GET", "/missing", "application/json"],
            ["GET", "/missing", "text/plain"],
            ["POST", "/health", "application/json"], // 405
        ]
        for (const [method, path, accept] of requests) {
            const res = await fetch(`${base}${path}`, {
                method,
                headers: { accept },
            })
            await res.text()
            equal(
                res.headers.get("cache-control"),
                "no-store",
                `${method} ${path} (${accept})`,
            )
        }
    })

    test("the home page and static files keep their caching", async () => {
        for (const path of ["/", "/favicon.ico"]) {
            const res = await fetch(`${base}${path}`)
            await res.arrayBuffer()
            equal(res.status, 200, path)
            ok(res.headers.get("cache-control") !== "no-store", path)
            ok(res.headers.get("etag"), path)
        }
    })

    test("each default GET route has a 405 route for the other methods", () => {
        deepEqual(
            [...defaultRoutes().entries()].map(([name, route]) => [
                name,
                route.url,
                route.method,
            ]),
            [
                ["INDEX", "/", "GET"],
                [
                    "INDEX_405",
                    "/",
                    ["DELETE", "PATCH", "POST", "PUT", "OPTIONS"],
                ],
                ["API_INDEX", "/api/", "GET"],
                [
                    "API_INDEX_405",
                    "/api/",
                    ["DELETE", "PATCH", "POST", "PUT", "OPTIONS"],
                ],
                ["HEALTH", "/health", "GET"],
                [
                    "HEALTH_405",
                    "/health",
                    ["DELETE", "PATCH", "POST", "PUT", "OPTIONS"],
                ],
            ],
        )
    })

    test("GET /health → 200 application/health+json with status pass", async () => {
        const res = await fetch(`${base}/health`)
        const body = (await res.json()) as {
            status: string
            version: string
            serviceId: string
            timestamp: string
            uptime: number
            checks?: unknown
            environment: { nodeVersion: string; platform: string }
            memory: { rss: number }
        }
        equal(res.status, 200)
        equal(res.statusText, "OK")
        match(
            res.headers.get("content-type") ?? "",
            /application\/health\+json/,
        )
        equal(body.status, "pass")
        equal(body.serviceId, "ts-http-server")
        equal(body.version, "0.0.0")
        ok(typeof body.timestamp === "string")
        ok(typeof body.uptime === "number")
        // No checks configured → no `checks` object in the report
        equal(body.checks, undefined)
        equal(body.environment.nodeVersion, process.version)
        ok(typeof body.environment.platform === "string")
        ok(typeof body.memory.rss === "number")
    })

    test("GET /api/ leaves the package name out of the message without one", async () => {
        const app = await listen({
            logger: getDummyLogger(),
            locals: { port: 0 },
            plugins: defaultPlugins({ locals: {} }),
            routes: defaultRoutes(),
        })
        try {
            const res = await app.inject({
                url: "/api/",
                headers: { accept: "application/json" },
            })
            deepEqual(res.json(), {
                message: "Welcome to the index page of the server API",
            })
        } finally {
            await app.close()
        }
    })

    test("GET /health reports the nodeEnv option, else NODE_ENV when the routes were made", async () => {
        const cases: [Map<string, RouteOptions>, string][] = [
            [defaultRoutes({ nodeEnv: "staging" }), "staging"],
            [
                await withNodeEnv("production", () => defaultRoutes()),
                "production",
            ],
            [
                await withNodeEnv(undefined, () => defaultRoutes()),
                "development",
            ],
            [await withNodeEnv("", () => defaultRoutes()), "development"],
        ]
        for (const [routes, expected] of cases) {
            const app = await listen({
                logger: getDummyLogger(),
                locals: { ...locals, port: 0 },
                plugins: defaultPlugins({ locals }),
                routes,
            })
            try {
                const res = await app.inject({ url: "/health" })
                const body = res.json() as { environment: { nodeEnv: string } }
                equal(body.environment.nodeEnv, expected)
            } finally {
                await app.close()
            }
        }
    })

    test("GET /health → 200 without memory when process.memoryUsage fails", async (t) => {
        // As it does with EMFILE once the file descriptors run out.
        t.mock.method(process, "memoryUsage", () => {
            throw Object.assign(new Error("EMFILE: too many open files"), {
                code: "EMFILE",
            })
        })
        const res = await fetch(`${base}/health`)
        const body = (await res.json()) as { status: string; memory?: unknown }
        equal(res.status, 200)
        equal(body.status, "pass")
        equal(body.memory, undefined)
    })

    test("HEAD /health → 200", async () => {
        const res = await fetch(`${base}/health`, { method: "HEAD" })
        equal(res.status, 200)
    })

    test("DELETE /health → 405 Method Not Allowed", async () => {
        const res = await fetch(`${base}/health`, { method: "DELETE" })
        equal(res.status, 405)
        equal(res.headers.get("allow"), "GET, HEAD")
    })

    test("POST /health → 405 Method Not Allowed", async () => {
        const res = await fetch(`${base}/health`, { method: "POST" })
        equal(res.status, 405)
        equal(res.headers.get("allow"), "GET, HEAD")
    })
})

suite("defaultRoutes [HTTP] with authPaths=['/api/**'] and mock verifyToken", () => {
    const testLogger = getDummyLogger()

    const locals = {
        pkg: {
            name: "ts-http-server",
            version: "0.0.0",
            description: "Test",
        },
    }

    const port = 19004
    const base = `http://localhost:${port}`
    let server: FastifyInstance

    before(async () => {
        const plugins = defaultPlugins({ locals })
        // Mock verifyToken: accepts only "Bearer test-token"
        const verifyToken = async (
            authorizationHeader: string | undefined,
        ): Promise<boolean> => authorizationHeader === "Bearer test-token"

        server = await listen({
            logger: testLogger,
            locals: { ...locals, port, authPaths: ["/api/**"] },
            plugins,
            routes: defaultRoutes().set("DOT_SEGMENT", {
                method: "GET",
                url: "/api/.well-known/thing",
                handler: async () => ({ reached: true }),
            }),
            verifyToken,
        })
    })

    after(async () => {
        await server.close()
    })

    test("GET /api/ without Authorization → 401 Unauthorized", async () => {
        const res = await fetch(`${base}/api/`, {
            headers: { accept: "application/json" },
        })
        const body = (await res.json()) as {
            statusCode: number
            error: string
            message: string
        }
        equal(res.status, 401)
        equal(res.headers.get("www-authenticate"), 'Bearer realm="api"')
        match(res.headers.get("content-type") ?? "", /application\/json/)
        equal(body.statusCode, 401)
        equal(body.error, "Unauthorized")
    })

    test("GET /api/ with invalid Authorization → 401 Unauthorized", async () => {
        const res = await fetch(`${base}/api/`, {
            headers: {
                accept: "application/json",
                authorization: "Bearer wrong-token",
            },
        })
        equal(res.status, 401)
        equal(
            res.headers.get("www-authenticate"),
            'Bearer realm="api", error="invalid_token"',
        )
    })

    test("GET /api/ with a lowercase bearer scheme → 401 with invalid_token", async () => {
        const res = await fetch(`${base}/api/`, {
            headers: { authorization: "bearer wrong-token" },
        })
        await res.text()
        equal(res.status, 401)
        equal(
            res.headers.get("www-authenticate"),
            'Bearer realm="api", error="invalid_token"',
        )
    })

    test("GET /api/ with Basic credentials → 401 without an error code", async () => {
        const res = await fetch(`${base}/api/`, {
            headers: { authorization: "Basic dXNlcjpwYXNz" },
        })
        await res.text()
        equal(res.status, 401)
        equal(res.headers.get("www-authenticate"), 'Bearer realm="api"')
    })

    test("GET /api/ with valid Authorization → 200 welcome message", async () => {
        const res = await fetch(`${base}/api/`, {
            headers: {
                accept: "application/json",
                authorization: "Bearer test-token",
            },
        })
        const body = (await res.json()) as { message: string }
        equal(res.status, 200)
        match(res.headers.get("content-type") ?? "", /application\/json/)
        ok(typeof body.message === "string")
    })

    test("DELETE /api/ with valid Authorization → 405 Method Not Allowed", async () => {
        const res = await fetch(`${base}/api/`, {
            method: "DELETE",
            headers: { authorization: "Bearer test-token" },
        })
        equal(res.status, 405)
        equal(res.headers.get("allow"), "GET, HEAD")
    })

    test("GET /api/.well-known/thing without Authorization → 401 (dot segment)", async () => {
        const res = await fetch(`${base}/api/.well-known/thing`, {
            headers: { accept: "application/json" },
        })
        await res.text()
        equal(res.status, 401)
    })

    test("GET /api/.well-known/thing with valid Authorization → 200", async () => {
        const res = await fetch(`${base}/api/.well-known/thing`, {
            headers: { authorization: "Bearer test-token" },
        })
        deepEqual(await res.json(), { reached: true })
        equal(res.status, 200)
    })

    test("GET /api/missing without Authorization → 404 (no route to protect)", async () => {
        const res = await fetch(`${base}/api/missing`, {
            headers: { accept: "application/json" },
        })
        await res.text()
        equal(res.status, 404)
    })

    test("GET / without Authorization → 200 (non-protected path)", async () => {
        const res = await fetch(`${base}/`, {
            headers: { accept: "text/html" },
        })
        equal(res.status, 200)
    })
})

suite("defaultRoutes [HTTP] with authPaths and custom authRealm", () => {
    const testLogger = getDummyLogger()

    const locals = {
        pkg: {
            name: "ts-http-server",
            version: "0.0.0",
            description: "Test",
        },
    }

    const port = 19006
    const base = `http://localhost:${port}`
    let server: FastifyInstance

    before(async () => {
        const plugins = defaultPlugins({ locals })
        server = await listen({
            logger: testLogger,
            locals: {
                ...locals,
                port,
                authPaths: ["/api/**"],
                authRealm: 'my "quoted" \\ realm',
            },
            plugins,
            routes: defaultRoutes(),
        })
    })

    after(async () => {
        await server.close()
    })

    test("GET /api/ without Authorization → 401 with the custom realm, escaped", async () => {
        const res = await fetch(`${base}/api/`, {
            headers: { accept: "application/json" },
        })
        equal(res.status, 401)
        equal(
            res.headers.get("www-authenticate"),
            'Bearer realm="my \\"quoted\\" \\\\ realm"',
        )
    })

    test("createAuthPreHandler rejects a realm a header cannot carry", () => {
        for (const realm of ["a\nb", "a\x00b", "a\u{20ac}b"]) {
            throws(
                () => createAuthPreHandler(["/api/**"], realm),
                /The auth realm holds a character an HTTP header cannot carry/,
            )
        }
        // Latin-1 letters are fine.
        createAuthPreHandler(["/api/**"], "Zürich")
    })
})

suite("defaultRoutes [HTTP] with no authPaths (auth disabled)", () => {
    const testLogger = getDummyLogger()

    const locals = {
        pkg: { name: "ts-http-server", version: "0.0.0", description: "Test" },
    }

    const port = 19005
    const base = `http://localhost:${port}`
    let server: FastifyInstance

    before(async () => {
        const plugins = defaultPlugins({ locals })
        // verifyToken always returns false — but authPaths is unset so it is never called
        const verifyToken = async (): Promise<boolean> => false

        server = await listen({
            logger: testLogger,
            locals: { ...locals, port },
            plugins,
            routes: defaultRoutes(),
            verifyToken,
        })
    })

    after(async () => {
        await server.close()
    })

    test("GET /api/ without Authorization → 200 (auth disabled)", async () => {
        const res = await fetch(`${base}/api/`, {
            headers: { accept: "application/json" },
        })
        const body = (await res.json()) as { message: string }
        equal(res.status, 200)
        ok(typeof body.message === "string")
    })

    test("GET /api/ with any Authorization → 200 (auth disabled)", async () => {
        const res = await fetch(`${base}/api/`, {
            headers: {
                accept: "application/json",
                authorization: "Bearer anything",
            },
        })
        equal(res.status, 200)
    })
})

// ---------------------------------------------------------------------------
// Health check mechanism suite
// ---------------------------------------------------------------------------

suite("defaultRoutes [HTTP] /health with dependency checks", () => {
    const records: LogRecord[] = []

    const locals = {
        pkg: { name: "ts-http-server", version: "0.0.0", description: "Test" },
    }

    const port = 19007
    const base = `http://localhost:${port}`
    let server: FastifyInstance

    before(async () => {
        const plugins = defaultPlugins({ locals })
        const routes = defaultRoutes({
            healthChecks: [
                {
                    name: "database:responseTime",
                    run: () => ({
                        status: "pass",
                        componentType: "datastore",
                        observedValue: 12,
                        observedUnit: "ms",
                    }),
                },
                {
                    name: "disk:utilization",
                    run: async () => ({
                        status: "warn",
                        observedValue: 91,
                        observedUnit: "%",
                    }),
                },
                {
                    name: "cache:availability",
                    run: () => {
                        throw new Error("connection refused")
                    },
                },
                {
                    name: "queue:availability",
                    run: () => Promise.reject("timed out"),
                },
                {
                    name: "mail:availability",
                    run: () => {
                        const error = new Error("smtp down")
                        delete error.stack
                        throw error
                    },
                },
                {
                    name: "search:availability",
                    run: () => ({ status: "fail", output: "Index rebuilding" }),
                },
                {
                    name: "slow:availability",
                    run: () => new Promise<HealthCheckResult>(() => {}),
                },
            ],
            healthCheckTimeout: 100,
        })
        await configure({
            sinks: {
                memory: (record: LogRecord) => {
                    records.push(record)
                },
            },
            loggers: [
                { category: [], sinks: ["memory"], lowestLevel: "error" },
                {
                    category: ["logtape", "meta"],
                    sinks: [],
                    parentSinks: "override",
                },
            ],
            reset: true,
        })
        server = await listen({
            logger: getLogger(["test-app"]),
            locals: { ...locals, port },
            plugins,
            routes,
        })
    })

    after(async () => {
        await server.close()
        await reset()
    })

    test("GET /health → 503 when a check fails, aggregating all checks", async () => {
        const res = await fetch(`${base}/health`)
        const body = (await res.json()) as {
            status: string
            checks: Record<
                string,
                Array<{
                    status: string
                    output?: string
                    observedValue?: unknown
                    observedUnit?: string
                    componentType?: string
                    time?: string
                }>
            >
        }
        equal(res.status, 503)
        equal(res.statusText, "Service Unavailable")
        match(
            res.headers.get("content-type") ?? "",
            /application\/health\+json/,
        )
        // Overall status is the worst of all checks (fail > warn > pass)
        equal(body.status, "fail")

        const db = body.checks["database:responseTime"]?.[0]
        equal(db?.status, "pass")
        equal(db?.componentType, "datastore")
        equal(db?.observedValue, 12)
        equal(db?.observedUnit, "ms")
        ok(typeof db?.time === "string")

        const disk = body.checks["disk:utilization"]?.[0]
        equal(disk?.status, "warn")
        equal(disk?.observedValue, 91)

        // A thrown check is reported as fail with a generic output: its
        // message can name internal hosts or users.
        const cache = body.checks["cache:availability"]?.[0]
        equal(cache?.status, "fail")
        equal(cache?.output, "Check failed")

        // So is a check rejecting with a non-Error value
        const queue = body.checks["queue:availability"]?.[0]
        equal(queue?.status, "fail")
        equal(queue?.output, "Check failed")

        // A check returning its own fail output keeps it
        const search = body.checks["search:availability"]?.[0]
        equal(search?.status, "fail")
        equal(search?.output, "Index rebuilding")

        // A check that never settles fails after the timeout
        const slow = body.checks["slow:availability"]?.[0]
        equal(slow?.status, "fail")
        equal(slow?.output, "Check timed out")
    })

    test("GET /health answers within the timeout when a check hangs", async () => {
        const started = Date.now()
        const res = await fetch(`${base}/health`)
        await res.text()
        equal(res.status, 503)
        ok(Date.now() - started < 2000)
    })

    test("GET /health logs the errors of the checks that throw", async () => {
        records.length = 0
        await (await fetch(`${base}/health`)).text()
        const messages = records
            .map((record) => record.message.join(""))
            .filter((message) => message.startsWith("Health check"))
        equal(messages.length, 4)
        ok(
            messages.some((m) =>
                m.startsWith(
                    "Health check cache:availability failed: Error: connection refused",
                ),
            ),
        )
        ok(
            messages.includes(
                "Health check queue:availability failed: timed out",
            ),
        )
        ok(
            messages.includes(
                "Health check slow:availability timed out after 100 ms",
            ),
        )
    })
})

suite("defaultRoutes healthCheckTimeout", () => {
    test("rejects a timeout that is not an integer from 1 to 2147483647", () => {
        for (const healthCheckTimeout of [0, -1, 1.5, Number.NaN, 2 ** 31]) {
            throws(() => defaultRoutes({ healthCheckTimeout }), RangeError)
        }
    })

    test("accepts the bounds", () => {
        defaultRoutes({ healthCheckTimeout: 1 })
        defaultRoutes({ healthCheckTimeout: 2 ** 31 - 1 })
    })
})

suite("defaultRoutes [HTTP] /health with only passing/warning checks", () => {
    const testLogger = getDummyLogger()

    const locals = {
        pkg: { name: "ts-http-server", version: "0.0.0", description: "Test" },
    }

    const port = 19008
    const base = `http://localhost:${port}`
    let server: FastifyInstance

    before(async () => {
        const plugins = defaultPlugins({ locals })
        const routes = defaultRoutes({
            healthChecks: [
                { name: "disk:utilization", run: () => ({ status: "warn" }) },
            ],
        })
        server = await listen({
            logger: testLogger,
            locals: { ...locals, port },
            plugins,
            routes,
        })
    })

    after(async () => {
        await server.close()
    })

    test("GET /health → 200 with status warn when worst check is warn", async () => {
        const res = await fetch(`${base}/health`)
        const body = (await res.json()) as {
            status: string
            checks: Record<string, unknown[]>
        }
        equal(res.status, 200)
        equal(body.status, "warn")
        ok(Array.isArray(body.checks["disk:utilization"]))
    })
})
