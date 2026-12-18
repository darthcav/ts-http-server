import {
    deepEqual,
    equal,
    match,
    ok,
    rejects,
    throws,
} from "node:assert/strict"
import process from "node:process"
import { after, before, suite, test } from "node:test"
import { getDummyLogger } from "@darthcav/ts-utils"
import { getLogger, type LogRecord, reset } from "@logtape/logtape"
import type { FastifyInstance, FastifyPluginAsync } from "fastify"
import defaultPlugins from "../defaults/defaultPlugins.ts"
import defaultRoutes from "../defaults/defaultRoutes.ts"
import { createMethodNotAllowedHandler } from "../handlers/methodNotAllowedHandler.ts"
import { createServer } from "../server.ts"
import type { TokenVerifier } from "../types.ts"
import {
    captureLogs,
    isErrorBody,
    isMessageBody,
    messageOf,
    readJson,
    startServer,
    testLocals,
} from "./helpers.ts"

const locals = testLocals()

suite("auth [HTTP] with config.auth routes and a mock verifyToken", () => {
    let base: string
    let server: FastifyInstance
    /** The tokens the verifier got, in order. */
    const verified: string[] = []

    before(async () => {
        // Accepts only "test-token".
        const verifyToken: TokenVerifier = async (token) => {
            verified.push(token)
            return token === "test-token" ? { sub: "test-user" } : undefined
        }

        ;({ server, base } = await startServer({
            logger: getDummyLogger(),
            locals,
            verifyToken,
            plugins: defaultPlugins({ locals }),
            routes: defaultRoutes()
                .set("PRIVATE", {
                    method: "GET",
                    url: "/api/private",
                    exposeHeadRoute: true,
                    config: { auth: true },
                    handler: async () => ({ reached: true }),
                })
                .set("PRIVATE_405", {
                    method: ["DELETE", "OPTIONS"],
                    url: "/api/private",
                    config: { auth: true },
                    handler: createMethodNotAllowedHandler(["GET", "HEAD"]),
                })
                .set("CLAIMS", {
                    method: "GET",
                    url: "/api/claims",
                    config: { auth: true },
                    handler: async (request) => ({
                        claims: request.tokenClaims,
                    }),
                })
                .set("PUBLIC_CLAIMS", {
                    method: "GET",
                    url: "/public/claims",
                    handler: async (request) => ({
                        hasClaims: request.tokenClaims !== undefined,
                    }),
                })
                .set("VALIDATED_BODY", {
                    method: "POST",
                    url: "/api/items",
                    config: { auth: true },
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

    test("without Authorization → 401 with a bare Bearer challenge", async () => {
        const res = await fetch(`${base}/api/private`, {
            headers: { accept: "application/json" },
        })
        const body = await readJson(res, isErrorBody)
        equal(res.status, 401)
        equal(res.headers.get("www-authenticate"), "Bearer")
        match(res.headers.get("content-type") ?? "", /application\/json/)
        equal(body.statusCode, 401)
        equal(body.error, "Unauthorized")
        equal(body.message, "Missing or invalid bearer token")
    })

    test("with a rejected token → 401 with invalid_token", async () => {
        const res = await fetch(`${base}/api/private`, {
            headers: { authorization: "Bearer wrong-token" },
        })
        await res.text()
        equal(res.status, 401)
        equal(
            res.headers.get("www-authenticate"),
            'Bearer error="invalid_token"',
        )
    })

    test("passes the verifier the token alone, read with the scheme in any letter case", async () => {
        for (const authorization of [
            "Bearer test-token",
            "bearer test-token",
            "BEARER  test-token",
        ]) {
            verified.length = 0
            const res = await fetch(`${base}/api/private`, {
                headers: { authorization },
            })
            deepEqual(await res.json(), { reached: true }, authorization)
            deepEqual(verified, ["test-token"], authorization)
        }
    })

    test("without bearer credentials → 401 without an error code or a verifier call", async () => {
        verified.length = 0
        for (const authorization of [
            "Basic dXNlcjpwYXNz",
            "Bearer",
            "Bearer ",
            "Bearer a b",
        ]) {
            const res = await fetch(`${base}/api/private`, {
                headers: { authorization },
            })
            await res.text()
            equal(res.status, 401, authorization)
            equal(res.headers.get("www-authenticate"), "Bearer", authorization)
        }
        deepEqual(verified, [])
    })

    test("a protected handler reads the claims as request.tokenClaims", async () => {
        const res = await fetch(`${base}/api/claims`, {
            headers: { authorization: "Bearer test-token" },
        })
        deepEqual(await res.json(), { claims: { sub: "test-user" } })
    })

    test("a public handler has no request.tokenClaims, even with a token", async () => {
        const res = await fetch(`${base}/public/claims`, {
            headers: { authorization: "Bearer test-token" },
        })
        deepEqual(await res.json(), { hasClaims: false })
    })

    test("the routes without config.auth stay public", async () => {
        const res = await fetch(`${base}/api/`, {
            headers: { accept: "application/json" },
        })
        const body = await readJson(res, isMessageBody)
        equal(res.status, 200)
        ok(body.message.startsWith("Welcome"))
    })

    test("the HEAD route of a protected GET route is protected too", async () => {
        const anonymous = await fetch(`${base}/api/private`, {
            method: "HEAD",
        })
        equal(anonymous.status, 401)
        const res = await fetch(`${base}/api/private`, {
            method: "HEAD",
            headers: { authorization: "Bearer test-token" },
        })
        equal(res.status, 200)
    })

    test("OPTIONS on a protected 405 route → 401 without a token, 405 with one", async () => {
        const anonymous = await fetch(`${base}/api/private`, {
            method: "OPTIONS",
        })
        await anonymous.text()
        equal(anonymous.status, 401)
        const res = await fetch(`${base}/api/private`, {
            method: "OPTIONS",
            headers: { authorization: "Bearer test-token" },
        })
        await res.text()
        equal(res.status, 405)
        equal(res.headers.get("allow"), "GET, HEAD")
    })

    test("POST without Authorization → 401 before the body is parsed or validated", async () => {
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
            equal(res.headers.get("www-authenticate"), "Bearer")
        }
    })

    test("POST with a valid token → the body is validated", async () => {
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

    test("a request no route matches → 404 without a token check", async () => {
        const res = await fetch(`${base}/api/missing`, {
            headers: { accept: "application/json" },
        })
        await res.text()
        equal(res.status, 404)
    })
})

suite("auth with a verifier returning something other than claims", () => {
    // A JavaScript verifier is not type-checked: JSON.parse stands for one.
    for (const value of ["true", "1", '"yes"', "null"]) {
        test(`rejects the request when it returns ${value}`, async (t) => {
            const server = createServer({
                logger: getDummyLogger(),
                locals: {},
                verifyToken: async () => JSON.parse(value),
                plugins: new Map(),
                routes: new Map([
                    [
                        "PRIVATE",
                        {
                            method: "GET",
                            url: "/private",
                            config: { auth: true },
                            handler: async () => ({ reached: true }),
                        },
                    ],
                ]),
            })
            t.after(() => server.close())

            const res = await server.inject({
                url: "/private",
                headers: { authorization: "Bearer anything" },
            })
            equal(res.statusCode, 401)
            equal(
                res.headers["www-authenticate"],
                'Bearer error="invalid_token"',
            )
        })
    }
})

suite("auth without verifyToken", () => {
    const message =
        /^Error: createServer\(\) got no verifyToken, but the route GET \/private requires a token \(config\.auth or authPaths\)$/

    test("a route that sets config.auth fails the startup", async (t) => {
        const server = createServer({
            logger: getDummyLogger(),
            locals: {},
            plugins: new Map(),
            routes: new Map([
                [
                    "PRIVATE",
                    {
                        method: "GET",
                        url: "/private",
                        config: { auth: true },
                        handler: async () => ({ reached: true }),
                    },
                ],
            ]),
        })
        t.after(() => server.close())
        await rejects(async () => server.ready(), message)
    })

    test("so does a route that a plugin adds", async (t) => {
        const plugin: FastifyPluginAsync = async (fastify) => {
            fastify.get("/private", { config: { auth: true } }, async () => ({
                reached: true,
            }))
        }
        const server = createServer({
            logger: getDummyLogger(),
            locals: {},
            plugins: new Map([["private", { plugin }]]),
            routes: new Map(),
        })
        t.after(() => server.close())
        await rejects(async () => server.ready(), message)
    })

    test("routes without config.auth are served", async (t) => {
        const server = createServer({
            logger: getDummyLogger(),
            locals: {},
            plugins: new Map(),
            routes: new Map([
                [
                    "PUBLIC",
                    {
                        method: "GET",
                        url: "/public",
                        config: { auth: false },
                        handler: async (request) => ({
                            hasClaims: request.tokenClaims !== undefined,
                        }),
                    },
                ],
            ]),
        })
        t.after(() => server.close())
        const res = await server.inject({
            url: "/public",
            headers: { authorization: "Bearer anything" },
        })
        deepEqual(res.json(), { hasClaims: false })
    })
})

suite("auth [HTTP] with authPaths", () => {
    let base: string
    let server: FastifyInstance
    const records: LogRecord[] = []

    before(async () => {
        await captureLogs(records, "info")
        const verifyToken: TokenVerifier = async (token) =>
            token === "test-token" ? { sub: "test-user" } : undefined
        const plugin: FastifyPluginAsync = async (fastify) => {
            fastify.get("/api/plugin", async () => ({ reached: true }))
        }
        const prefixed: FastifyPluginAsync = async (fastify) => {
            fastify.get("/items", async () => ({ reached: true }))
            // Served at /v2 and /v2/, with one onRoute call.
            fastify.get("/", async () => ({ reached: true }))
        }
        const plugins = defaultPlugins({ locals })
            .set("plugin", { plugin })
            .set("prefixed", { plugin: prefixed, opts: { prefix: "/v2" } })
        ;({ server, base } = await startServer({
            logger: getLogger(["auth-paths-test"]),
            locals,
            verifyToken,
            authPaths: ["/api/*", "/health", "/v2/*"],
            plugins,
            routes: defaultRoutes().set("ITEM", {
                method: "GET",
                url: "/api/items/:id",
                handler: async (request) => ({ claims: request.tokenClaims }),
            }),
        }))
    })

    after(async () => {
        await server.close()
        await reset()
    })

    test("protects the routes of an exact URL or a prefix, plugin routes included", async () => {
        for (const [method, path] of [
            ["GET", "/api/"],
            ["OPTIONS", "/api/"],
            ["GET", "/api/items/1"],
            ["GET", "/api/plugin"],
            ["GET", "/v2/items"],
            ["GET", "/v2"],
            ["GET", "/v2/"],
            ["HEAD", "/v2/"],
            ["GET", "/health"],
            ["HEAD", "/health"],
            ["OPTIONS", "/health"],
        ] as const) {
            const res = await fetch(`${base}${path}`, { method })
            equal(res.status, 401, `${method} ${path}`)
            equal(res.headers.get("www-authenticate"), "Bearer")
        }
        const res = await fetch(`${base}/api/items/1`, {
            headers: { authorization: "Bearer test-token" },
        })
        deepEqual(await res.json(), { claims: { sub: "test-user" } })
    })

    test("leaves the other routes public", async () => {
        for (const path of ["/", "/favicon.ico"]) {
            equal((await fetch(`${base}${path}`)).status, 200, path)
        }
    })

    test("logs the URLs of the protected routes once ready", () => {
        const logged = records.map(messageOf)
        const line = logged.find((message) =>
            message.startsWith("Routes requiring a token (authPaths): "),
        )
        ok(line, logged.join("\n"))
        for (const url of [
            "/api/",
            "/api/items/:id",
            "/api/plugin",
            "/v2/items",
            "/v2",
            "/health",
        ]) {
            ok(line.split(": ")[1]?.split(", ").includes(url), url)
        }
        ok(!line.includes("/docs"))
    })
})

suite("auth with invalid or unused authPaths", () => {
    /** Creates a server with `authPaths` and one `/private` route. */
    function serverWith(
        authPaths: readonly string[],
        verifyToken?: TokenVerifier,
    ): FastifyInstance {
        return createServer({
            logger: getDummyLogger(),
            locals: {},
            ...(verifyToken ? { verifyToken } : {}),
            authPaths,
            plugins: new Map(),
            routes: new Map([
                [
                    "PRIVATE",
                    {
                        method: "GET",
                        url: "/private",
                        handler: async () => ({ reached: true }),
                    },
                ],
            ]),
        })
    }
    const verifyToken: TokenVerifier = async () => ({ sub: "x" })

    test("throws for an entry that is not a route URL or a prefix ending in *", () => {
        for (const entry of ["", "*", "private", "/a*b", "/a**", " /private"]) {
            throws(
                () => serverWith([entry], verifyToken),
                new RegExp(
                    `^Error: createServer\\(\\) got an authPaths entry that is neither a route URL nor a prefix ending in \\*: ${RegExp.escape(entry)}$`,
                ),
                JSON.stringify(entry),
            )
        }
    })

    test("an entry that matches no route fails the startup", async (t) => {
        const server = serverWith(
            ["/private", "/privat", "/public/*"],
            verifyToken,
        )
        t.after(() => server.close())
        await rejects(
            async () => server.ready(),
            /^Error: createServer\(\) got authPaths entries that match no route: \/privat, \/public\/\*$/,
        )
    })

    test("a route it protects fails the startup without verifyToken", async (t) => {
        const server = serverWith(["/priv*"])
        t.after(() => server.close())
        await rejects(
            async () => server.ready(),
            /^Error: createServer\(\) got no verifyToken, but the route GET \/private requires a token \(config\.auth or authPaths\)$/,
        )
    })

    test("follows the caseSensitive router option of fastifyOptions", async (t) => {
        // Fastify 5 still applies the top-level caseSensitive option, with a
        // deprecation warning (FSTDEP022) that the cases passing it print.
        // Fastify 6 drops the option: this assertion then fails.
        const warnings: string[] = []
        const onWarning = (warning: Error & { code?: string }): void => {
            warnings.push(warning.code ?? warning.name)
        }
        process.on("warning", onWarning)
        t.after(() => process.off("warning", onWarning))
        for (const [fastifyOptions, insensitive] of [
            [{}, false],
            [{ caseSensitive: false }, true],
            [{ routerOptions: { caseSensitive: false } }, true],
            [
                {
                    caseSensitive: false,
                    routerOptions: { caseSensitive: true },
                },
                false,
            ],
        ] as const) {
            const server = createServer({
                logger: getDummyLogger(),
                locals: {},
                verifyToken: async () => undefined,
                authPaths: ["/api/*", "/other"],
                fastifyOptions,
                plugins: new Map(),
                routes: new Map([
                    [
                        "MIXED",
                        {
                            method: "GET",
                            url: "/API/Items",
                            handler: async () => ({ reached: true }),
                        },
                    ],
                    [
                        "OTHER",
                        {
                            method: "GET",
                            url: "/other",
                            handler: async () => ({ reached: true }),
                        },
                    ],
                ]),
            })
            const name = JSON.stringify(fastifyOptions)
            if (insensitive) {
                t.after(() => server.close())
                const res = await server.inject({ url: "/api/items" })
                equal(res.statusCode, 401, name)
            } else {
                // "/api/*" misses "/API/Items", and so matches no route.
                await rejects(
                    async () => server.ready(),
                    /match no route: \/api\/\*$/,
                    name,
                )
            }
        }
        ok(warnings.includes("FSTDEP022"), warnings.join(", "))
    })

    test("an empty list protects nothing", async (t) => {
        const server = serverWith([])
        t.after(() => server.close())
        equal((await server.inject({ url: "/private" })).statusCode, 200)
    })
})
