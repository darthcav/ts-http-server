import { deepEqual, equal, match, ok, throws } from "node:assert/strict"
import { after, before, suite, test } from "node:test"
import { getDummyLogger } from "@darthcav/ts-utils"
import type { FastifyInstance } from "fastify"
import defaultPlugins from "../defaults/defaultPlugins.ts"
import defaultRoutes from "../defaults/defaultRoutes.ts"
import { createAuthPreHandler } from "../hooks/authPreHandler.ts"
import { isErrorBody, isMessageBody, readJson, startServer } from "./helpers.ts"

/** A verifier that rejects every token. */
const denyAllTokens = async (): Promise<boolean> => false

suite("auth [HTTP] with auth.paths=['/api/**'] and mock verifyToken", () => {
    const testLogger = getDummyLogger()

    const locals = {
        pkg: {
            name: "ts-http-server",
            version: "0.0.0",
            description: "Test",
        },
    }

    let base: string
    let server: FastifyInstance

    before(async () => {
        const plugins = defaultPlugins({ locals })
        // Mock verifyToken: accepts only "Bearer test-token"
        const verifyToken = async (
            authorizationHeader: string | undefined,
        ): Promise<boolean> => authorizationHeader === "Bearer test-token"

        ;({ server, base } = await startServer({
            logger: testLogger,
            locals,
            auth: { paths: ["/api/**"], verifyToken },
            plugins,
            routes: defaultRoutes()
                .set("DOT_SEGMENT", {
                    method: "GET",
                    url: "/api/.well-known/thing",
                    handler: async () => ({ reached: true }),
                })
                .set("VALIDATED_BODY", {
                    method: "POST",
                    url: "/api/items",
                    schema: {
                        body: {
                            type: "object",
                            required: ["name"],
                            properties: { name: { type: "string" } },
                        },
                    },
                    handler: async () => ({ created: true }),
                }),
        }))
    })

    after(async () => {
        await server.close()
    })

    test("GET /api/ without Authorization → 401 Unauthorized", async () => {
        const res = await fetch(`${base}/api/`, {
            headers: { accept: "application/json" },
        })
        const body = await readJson(res, isErrorBody)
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
        const body = await readJson(res, isMessageBody)
        equal(res.status, 200)
        match(res.headers.get("content-type") ?? "", /application\/json/)
        ok(typeof body.message === "string")
    })

    test("OPTIONS /api/ → 401 without a token, 405 with one", async () => {
        const anonymous = await fetch(`${base}/api/`, { method: "OPTIONS" })
        await anonymous.text()
        equal(anonymous.status, 401)
        const res = await fetch(`${base}/api/`, {
            method: "OPTIONS",
            headers: { authorization: "Bearer test-token" },
        })
        await res.text()
        equal(res.status, 405)
        equal(res.headers.get("allow"), "GET, HEAD")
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

    test("POST /api/items without Authorization → 401 before the body is parsed or validated", async () => {
        for (const body of ["{not json", "{}"]) {
            const res = await fetch(`${base}/api/items`, {
                method: "POST",
                headers: {
                    accept: "application/json",
                    "content-type": "application/json",
                },
                body,
            })
            await res.text()
            equal(res.status, 401, body)
            equal(res.headers.get("www-authenticate"), 'Bearer realm="api"')
        }
    })

    test("POST /api/items with valid Authorization → the body is validated", async () => {
        const headers = {
            accept: "application/json",
            authorization: "Bearer test-token",
            "content-type": "application/json",
        }
        const invalid = await fetch(`${base}/api/items`, {
            method: "POST",
            headers,
            body: "{}",
        })
        await invalid.text()
        equal(invalid.status, 400)
        const valid = await fetch(`${base}/api/items`, {
            method: "POST",
            headers,
            body: JSON.stringify({ name: "x" }),
        })
        deepEqual(await valid.json(), { created: true })
        equal(valid.status, 200)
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

suite("auth [HTTP] with auth.paths and a custom auth.realm", () => {
    const testLogger = getDummyLogger()

    const locals = {
        pkg: {
            name: "ts-http-server",
            version: "0.0.0",
            description: "Test",
        },
    }

    let base: string
    let server: FastifyInstance

    before(async () => {
        const plugins = defaultPlugins({ locals })
        ;({ server, base } = await startServer({
            logger: testLogger,
            locals,
            auth: {
                paths: ["/api/**"],
                realm: 'my "quoted" \\ realm',
                verifyToken: denyAllTokens,
            },
            plugins,
            routes: defaultRoutes(),
        }))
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
                () =>
                    createAuthPreHandler({
                        paths: ["/api/**"],
                        realm,
                        verifyToken: denyAllTokens,
                    }),
                /The auth realm holds a character an HTTP header cannot carry/,
            )
        }
        // Latin-1 letters are fine.
        createAuthPreHandler({
            paths: ["/api/**"],
            realm: "Zürich",
            verifyToken: denyAllTokens,
        })
    })
})

suite("auth [HTTP] with auth.paths=['/**']", () => {
    const locals = {
        pkg: { name: "ts-http-server", version: "0.0.0", description: "Test" },
    }

    let base: string
    let server: FastifyInstance

    before(async () => {
        ;({ server, base } = await startServer({
            locals,
            auth: {
                paths: ["/**"],
                verifyToken: async (header) => header === "Bearer test-token",
            },
            plugins: defaultPlugins({ locals, docs: false }),
            routes: defaultRoutes(),
        }))
    })

    after(async () => {
        await server.close()
    })

    // The globs match route patterns: @fastify/static serves src/public/
    // through its "/*" route, so "/**" protects the assets of the pages too.
    test("protects the pages, /health, and the static assets", async () => {
        for (const path of [
            "/",
            "/health",
            "/favicon.ico",
            "/js/color-mode.js",
            "/vendor/bootstrap/bootstrap.min.css",
            "/missing.txt",
        ]) {
            const res = await fetch(`${base}${path}`)
            await res.text()
            equal(res.status, 401, path)
        }
        const res = await fetch(`${base}/js/color-mode.js`, {
            headers: { authorization: "Bearer test-token" },
        })
        await res.text()
        equal(res.status, 200)
    })

    test("a request no route matches → 404 without a token check", async () => {
        // @fastify/static answers GET and HEAD only.
        const res = await fetch(`${base}/missing.txt`, { method: "POST" })
        await res.text()
        equal(res.status, 404)
    })
})

suite("auth [HTTP] without auth (auth disabled)", () => {
    const testLogger = getDummyLogger()

    const locals = {
        pkg: { name: "ts-http-server", version: "0.0.0", description: "Test" },
    }

    let base: string
    let server: FastifyInstance

    before(async () => {
        const plugins = defaultPlugins({ locals })

        ;({ server, base } = await startServer({
            logger: testLogger,
            locals,
            plugins,
            routes: defaultRoutes(),
        }))
    })

    after(async () => {
        await server.close()
    })

    test("GET /api/ without Authorization → 200 (auth disabled)", async () => {
        const res = await fetch(`${base}/api/`, {
            headers: { accept: "application/json" },
        })
        const body = await readJson(res, isMessageBody)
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
