import { equal, match, ok, throws } from "node:assert/strict"
import process from "node:process"
import { after, before, suite, test } from "node:test"
import { setTimeout as sleep } from "node:timers/promises"
import { getDummyLogger } from "@darthcav/ts-utils"
import { configure, getLogger, type LogRecord, reset } from "@logtape/logtape"
import type { FastifyInstance, RouteOptions } from "fastify"
import defaultPlugins from "../defaults/defaultPlugins.ts"
import type { HealthCheckResult } from "../defaults/defaultRoutes.ts"
import defaultRoutes from "../defaults/defaultRoutes.ts"
import type { PackageMetadata } from "../types.ts"
import {
    isHealthReport,
    readJson,
    startServer,
    withNodeEnv,
} from "./helpers.ts"

// ---------------------------------------------------------------------------
// Health report suite
// ---------------------------------------------------------------------------

suite("/health [HTTP]", () => {
    const locals = {
        pkg: { name: "ts-http-server", version: "0.0.0", description: "Test" },
    }

    let base: string
    let server: FastifyInstance

    before(async () => {
        ;({ server, base } = await startServer({
            locals,
            plugins: defaultPlugins({ locals }),
            routes: defaultRoutes(),
        }))
    })

    after(async () => {
        await server.close()
    })

    test("GET /health → 200 application/health+json with status pass", async () => {
        const res = await fetch(`${base}/health`)
        const body = await readJson(res, isHealthReport)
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
        ok(typeof body.memory?.rss === "number")
    })

    test("GET /health leaves out the package fields that are not strings", async () => {
        // A JavaScript caller can pass any package.json value.
        const pkg: PackageMetadata = JSON.parse(
            '{ "name": 42, "version": 1, "description": {} }',
        )
        const { server: app } = await startServer({
            locals: { pkg },
            plugins: defaultPlugins({ locals: { pkg } }),
            routes: defaultRoutes(),
        })
        try {
            const res = await app.inject({ url: "/health" })
            const body = await readJson(res, isHealthReport)
            for (const key of [
                "version",
                "releaseId",
                "serviceId",
                "description",
            ]) {
                equal(key in body, false, key)
            }
        } finally {
            await app.close()
        }
    })

    test("GET /health stamps each check with its own time", async () => {
        // A JavaScript check can return a time; the report replaces it.
        const stale = "1970-01-01T00:00:00.000Z"
        const { server: app } = await startServer({
            locals,
            plugins: defaultPlugins({ locals }),
            routes: defaultRoutes({
                healthChecks: [
                    {
                        name: "clock:offset",
                        run: () =>
                            JSON.parse(
                                `{ "status": "pass", "time": "${stale}" }`,
                            ),
                    },
                ],
            }),
        })
        try {
            const res = await app.inject({ url: "/health" })
            const body = await readJson(res, isHealthReport)
            const time = body.checks?.["clock:offset"]?.[0]?.time
            ok(typeof time === "string")
            ok(time !== stale)
            ok(Date.parse(time) > Date.parse(stale))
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
            const { server: app } = await startServer({
                locals,
                plugins: defaultPlugins({ locals }),
                routes,
            })
            try {
                const res = await app.inject({ url: "/health" })
                const body = await readJson(res, isHealthReport)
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
        const body = await readJson(res, isHealthReport)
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

// ---------------------------------------------------------------------------
// Health check mechanism suite
// ---------------------------------------------------------------------------

suite("/health [HTTP] with dependency checks", () => {
    const records: LogRecord[] = []

    const locals = {
        pkg: { name: "ts-http-server", version: "0.0.0", description: "Test" },
    }

    let base: string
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
        ;({ server, base } = await startServer({
            logger: getLogger(["test-app"]),
            locals,
            plugins,
            routes,
        }))
    })

    after(async () => {
        await server.close()
        await reset()
    })

    test("GET /health → 503 when a check fails, aggregating all checks", async () => {
        const res = await fetch(`${base}/health`)
        const body = await readJson(res, isHealthReport)
        equal(res.status, 503)
        equal(res.statusText, "Service Unavailable")
        match(
            res.headers.get("content-type") ?? "",
            /application\/health\+json/,
        )
        // Overall status is the worst of all checks (fail > warn > pass)
        equal(body.status, "fail")

        const db = body.checks?.["database:responseTime"]?.[0]
        equal(db?.status, "pass")
        equal(db?.componentType, "datastore")
        equal(db?.observedValue, 12)
        equal(db?.observedUnit, "ms")
        ok(typeof db?.time === "string")

        const disk = body.checks?.["disk:utilization"]?.[0]
        equal(disk?.status, "warn")
        equal(disk?.observedValue, 91)

        // A thrown check is reported as fail with a generic output: its
        // message can name internal hosts or users.
        const cache = body.checks?.["cache:availability"]?.[0]
        equal(cache?.status, "fail")
        equal(cache?.output, "Check failed")

        // So is a check rejecting with a non-Error value
        const queue = body.checks?.["queue:availability"]?.[0]
        equal(queue?.status, "fail")
        equal(queue?.output, "Check failed")

        // A check returning its own fail output keeps it
        const search = body.checks?.["search:availability"]?.[0]
        equal(search?.status, "fail")
        equal(search?.output, "Index rebuilding")

        // A check that never settles fails after the timeout
        const slow = body.checks?.["slow:availability"]?.[0]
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

suite("/health [HTTP] with checks returning invalid results", () => {
    const records: LogRecord[] = []
    const locals = { pkg: { name: "ts-http-server", version: "0.0.0" } }
    // A JavaScript check can resolve to any value: JSON.parse() returns one
    // the types do not check.
    const invalid: [string, string][] = [
        ["string", '"pass"'],
        ["null", "null"],
        ["array", '["pass"]'],
        ["missing", "{}"],
        ["unknown", '{ "status": "bogus" }'],
        ["output", '{ "status": "pass", "output": 42 }'],
        ["componentId", '{ "status": "pass", "componentId": {} }'],
    ]
    let server: FastifyInstance

    before(async () => {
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
        ;({ server } = await startServer({
            logger: getLogger(["test-app"]),
            locals,
            plugins: defaultPlugins({ locals }),
            routes: defaultRoutes({
                healthChecks: [
                    ...invalid.map(([name, json]) => ({
                        name,
                        run: () => JSON.parse(json),
                    })),
                    {
                        name: "valid",
                        run: () => ({
                            status: "pass" as const,
                            componentId: "db-1",
                            output: "ok",
                        }),
                    },
                ],
            }),
        }))
    })

    after(async () => {
        await server.close()
        await reset()
    })

    test("GET /health → 503, reporting each invalid result as fail", async () => {
        records.length = 0
        const res = await server.inject("/health")
        const body = await readJson(res, isHealthReport)
        equal(res.statusCode, 503)
        equal(body.status, "fail")
        for (const [name] of invalid) {
            const check = body.checks?.[name]?.[0]
            equal(check?.status, "fail", name)
            equal(check?.output, "Invalid check result", name)
            ok(typeof check?.time === "string", name)
        }
        const valid = body.checks?.["valid"]?.[0]
        equal(valid?.status, "pass")
        equal(valid?.componentId, "db-1")
        equal(valid?.output, "ok")

        const messages = records.map((record) => record.message.join(""))
        for (const [name, reason] of [
            ["string", "not an object"],
            ["null", "not an object"],
            ["array", "not an object"],
            ["missing", "no status pass, warn or fail"],
            ["unknown", "no status pass, warn or fail"],
            ["output", "output is not a string"],
            ["componentId", "componentId is not a string"],
        ]) {
            ok(
                messages.includes(
                    `Health check ${name} returned an invalid result: ${reason}`,
                ),
                name,
            )
        }
    })
})

suite("/health check signal", () => {
    test("aborts the signal of a check that outlives the timeout", async (t) => {
        let signal: AbortSignal | undefined
        const { server } = await startServer({
            plugins: new Map(),
            routes: defaultRoutes({
                healthCheckTimeout: 50,
                healthChecks: [
                    {
                        name: "hanging:availability",
                        run: (given) => {
                            signal = given
                            return new Promise<HealthCheckResult>(() => {})
                        },
                    },
                ],
            }),
        })
        t.after(() => server.close())

        const body = await readJson(
            await server.inject("/health"),
            isHealthReport,
        )
        equal(
            body.checks?.["hanging:availability"]?.[0]?.output,
            "Check timed out",
        )
        equal(signal?.aborted, true)
        equal(
            signal?.reason instanceof DOMException && signal.reason.name,
            "TimeoutError",
        )
    })

    test("never aborts the signal of a check that finished in time", async (t) => {
        let signal: AbortSignal | undefined
        const { server } = await startServer({
            plugins: new Map(),
            routes: defaultRoutes({
                healthCheckTimeout: 20,
                healthChecks: [
                    {
                        name: "quick:availability",
                        run: (given) => {
                            signal = given
                            return { status: "pass" }
                        },
                    },
                ],
            }),
        })
        t.after(() => server.close())

        const response = await server.inject("/health")
        equal(response.statusCode, 200)
        // Wait past the timeout: a timer left running would abort it now.
        await sleep(60)
        equal(signal?.aborted, false)
    })
})

suite("/health healthCheckTimeout", () => {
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

suite("/health [HTTP] with only passing/warning checks", () => {
    const testLogger = getDummyLogger()

    const locals = {
        pkg: { name: "ts-http-server", version: "0.0.0", description: "Test" },
    }

    let base: string
    let server: FastifyInstance

    before(async () => {
        const plugins = defaultPlugins({ locals })
        const routes = defaultRoutes({
            healthChecks: [
                { name: "disk:utilization", run: () => ({ status: "warn" }) },
            ],
        })
        ;({ server, base } = await startServer({
            logger: testLogger,
            locals,
            plugins,
            routes,
        }))
    })

    after(async () => {
        await server.close()
    })

    test("GET /health → 200 with status warn when worst check is warn", async () => {
        const res = await fetch(`${base}/health`)
        const body = await readJson(res, isHealthReport)
        equal(res.status, 200)
        equal(body.status, "warn")
        ok(Array.isArray(body.checks?.["disk:utilization"]))
    })
})

suite("/health [HTTP] with checks named after Object.prototype members", () => {
    const locals = {
        pkg: { name: "ts-http-server", version: "0.0.0", description: "Test" },
    }

    let base: string
    let server: FastifyInstance

    before(async () => {
        ;({ server, base } = await startServer({
            locals,
            plugins: defaultPlugins({ locals }),
            routes: defaultRoutes({
                healthChecks: ["constructor", "__proto__", "toString"].map(
                    (name) => ({ name, run: () => ({ status: "pass" }) }),
                ),
            }),
        }))
    })

    after(async () => {
        await server.close()
    })

    test("GET /health → 200 with an own checks entry for each name", async () => {
        const res = await fetch(`${base}/health`)
        const body = await readJson(res, isHealthReport)
        equal(res.status, 200)
        equal(body.status, "pass")
        for (const name of ["constructor", "__proto__", "toString"]) {
            ok(body.checks && Object.hasOwn(body.checks, name), name)
            equal(body.checks[name]?.length, 1, name)
            equal(body.checks[name]?.[0]?.status, "pass", name)
        }
    })
})
