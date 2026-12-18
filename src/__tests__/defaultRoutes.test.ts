import { deepEqual, equal, match, ok } from "node:assert/strict"
import { request as httpRequest } from "node:http"
import { after, before, suite, test } from "node:test"
import { getDummyLogger } from "@darthcav/ts-utils"
import type { FastifyInstance, RouteOptions } from "fastify"
import defaultPlugins from "../defaults/defaultPlugins.ts"
import defaultRoutes from "../defaults/defaultRoutes.ts"
import type { PackageMetadata } from "../types.ts"
import {
    isErrorBody,
    isMessageBody,
    readJson,
    sharesObject,
    startServer,
    testLocals,
} from "./helpers.ts"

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
    const locals = testLocals()
    const routes = new Map([...defaultRoutes(), ...errorRoute()])

    let port: number
    let base: string
    let server: FastifyInstance

    before(async () => {
        const plugins = defaultPlugins({ locals })
        ;({ server, base, port } = await startServer({
            logger: testLogger,
            locals,
            plugins,
            routes,
        }))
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
        const body = await readJson(res, isErrorBody)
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
        const body = await readJson(res, isErrorBody)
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
        const body = await readJson(res, isErrorBody)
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
        equal(res.status, 500)
        equal(res.statusText, "Internal Server Error")
        match(res.headers.get("content-type") ?? "", /application\/json/)
        // Boom's generic message: the thrown error's own message never leaks.
        deepEqual(await readJson(res, isErrorBody), {
            statusCode: 500,
            error: "Internal Server Error",
            message: "An internal server error occurred",
        })
    })

    test("GET /favicon.ico → 200 (the browsers' default icon path)", async () => {
        const res = await fetch(`${base}/favicon.ico`)
        await res.arrayBuffer()
        equal(res.status, 200)
        match(res.headers.get("content-type") ?? "", /^image\//)
    })

    test("GET Chromium DevTools probe → 204 empty (no 404 log)", async () => {
        for (const query of ["", "?v=1"]) {
            const res = await fetch(
                `${base}/.well-known/appspecific/com.chrome.devtools.json${query}`,
            )
            equal(res.status, 204, query)
            equal(await res.text(), "")
        }
    })

    test("GET / with Referer header → 200 text/html", async () => {
        const res = await fetch(`${base}/`, {
            headers: { accept: "text/html", referer: `${base}/` },
        })
        equal(res.status, 200)
        match(res.headers.get("content-type") ?? "", /text\/html/)
    })

    test("GET / without User-Agent → 200 (covers the logResponse user-agent fallback)", async () => {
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
        const body = await readJson(res, isMessageBody)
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

    test("each default GET route but the DevTools probe has a 405 route for the other methods", () => {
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
                [
                    "DEVTOOLS_PROBE",
                    "/.well-known/appspecific/com.chrome.devtools.json",
                    "GET",
                ],
            ],
        )
    })

    test("each call gets its own copies of the route schemas", () => {
        const schemas = (): unknown[] =>
            [...defaultRoutes().values()].map(({ schema }) => schema)
        const first = schemas()
        const second = schemas()
        deepEqual(first, second)
        equal(sharesObject(first, second), false)
    })

    test("GET /api/ leaves the package name out of the message without a string one", async () => {
        // A JavaScript caller can pass any package.json value.
        const numericName: PackageMetadata = JSON.parse('{ "name": 42 }')
        for (const locals of [{}, { pkg: numericName }]) {
            const { server: app } = await startServer({
                locals,
                plugins: defaultPlugins({ locals }),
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
        }
    })
})
