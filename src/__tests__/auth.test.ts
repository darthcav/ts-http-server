import { deepEqual, equal, match, ok, throws } from "node:assert/strict"
import { after, before, suite, test } from "node:test"
import { getDummyLogger } from "@darthcav/ts-utils"
import type { FastifyInstance } from "fastify"
import defaultPlugins from "../defaults/defaultPlugins.ts"
import defaultRoutes from "../defaults/defaultRoutes.ts"
import { createAuthPreHandler } from "../hooks/authPreHandler.ts"
import { startServer } from "./helpers.ts"

suite("auth [HTTP] with authPaths=['/api/**'] and mock verifyToken", () => {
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
            locals: { ...locals, authPaths: ["/api/**"] },
            plugins,
            routes: defaultRoutes().set("DOT_SEGMENT", {
                method: "GET",
                url: "/api/.well-known/thing",
                handler: async () => ({ reached: true }),
            }),
            verifyToken,
        }))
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

suite("auth [HTTP] with authPaths and custom authRealm", () => {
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
            locals: {
                ...locals,
                authPaths: ["/api/**"],
                authRealm: 'my "quoted" \\ realm',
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
                () => createAuthPreHandler(["/api/**"], realm),
                /The auth realm holds a character an HTTP header cannot carry/,
            )
        }
        // Latin-1 letters are fine.
        createAuthPreHandler(["/api/**"], "Zürich")
    })
})

suite("auth [HTTP] with no authPaths (auth disabled)", () => {
    const testLogger = getDummyLogger()

    const locals = {
        pkg: { name: "ts-http-server", version: "0.0.0", description: "Test" },
    }

    let base: string
    let server: FastifyInstance

    before(async () => {
        const plugins = defaultPlugins({ locals })
        // verifyToken always returns false — but authPaths is unset so it is never called
        const verifyToken = async (): Promise<boolean> => false

        ;({ server, base } = await startServer({
            logger: testLogger,
            locals,
            plugins,
            routes: defaultRoutes(),
            verifyToken,
        }))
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
