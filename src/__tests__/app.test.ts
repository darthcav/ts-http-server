import { deepEqual, equal, match, ok, throws } from "node:assert/strict"
import { suite, test } from "node:test"
import { getDummyLogger } from "@darthcav/ts-utils"
import pkg from "../../package.json" with { type: "json" }
import { createAppOptions } from "../app.ts"
import { type AppConfig, readConfig } from "../config.ts"
import { createServer } from "../server.ts"
import { isHealthReport, readJson, startServer } from "./helpers.ts"

// ---------------------------------------------------------------------------
// The wiring of src/start.ts, which coverage leaves out
// ---------------------------------------------------------------------------

const minimal: AppConfig = {
    host: "localhost",
    port: 8888,
    nodeEnv: "staging",
}

const full: AppConfig = {
    ...minimal,
    trustProxy: "10.0.0.0/8",
    docs: true,
}

suite("createAppOptions", () => {
    test("builds the locals, plugins and routes of a minimal configuration", () => {
        const logger = getDummyLogger()
        const options = createAppOptions(minimal, logger)

        equal(options.logger, logger)
        deepEqual(options.locals, { pkg })
        equal(options.verifyToken, undefined)
        equal(options.authPaths, undefined)
        ok(options.plugins.has("@fastify/static"))
        ok(options.routes.has("HEALTH"))
        equal(options.fastifyOptions, undefined)
    })

    test("passes the proxy and docs settings on", () => {
        const options = createAppOptions(full, getDummyLogger())

        deepEqual(options.locals, { pkg })
        deepEqual(options.fastifyOptions, { trustProxy: "10.0.0.0/8" })
        // docs: true adds Swagger whatever NODE_ENV is.
        ok(options.plugins.has("@fastify/swagger"))
    })

    test("serves /health with the configured NODE_ENV", async (t) => {
        const { server, base } = await startServer(
            createAppOptions(minimal, getDummyLogger()),
        )
        t.after(() => server.close())

        const res = await fetch(`${base}/health`)
        const body = await readJson(res, isHealthReport)
        equal(body.environment.nodeEnv, "staging")
        match(res.headers.get("content-type") ?? "", /json/)
    })

    test("protects the AUTH_PATHS routes with a verifier of the OIDC provider", async (t) => {
        const options = createAppOptions(
            readConfig({
                NODE_ENV: "test",
                OIDC_ISSUER: "http://localhost:1/realms/r",
                OIDC_AUDIENCE: "api",
                AUTH_PATHS: "/health",
            }),
            getDummyLogger(),
        )
        equal(typeof options.verifyToken, "function")
        deepEqual(options.authPaths, ["/health"])

        const server = createServer(options)
        t.after(() => server.close())
        equal((await server.inject({ url: "/health" })).statusCode, 401)
        equal((await server.inject({ url: "/" })).statusCode, 200)
    })

    test("fails for an issuer the verifier refuses", () => {
        throws(
            () =>
                createAppOptions(
                    readConfig({
                        NODE_ENV: "production",
                        OIDC_ISSUER: "http://auth.example.com/realms/r",
                        OIDC_AUDIENCE: "api",
                        AUTH_PATHS: "/api/*",
                    }),
                    getDummyLogger(),
                ),
            /must use https: with NODE_ENV=production/,
        )
    })

    test("hands Fastify every TRUST_PROXY allowlist readConfig accepts", async () => {
        for (const value of [
            "192.0.2.1",
            "0.0.0.0/1",
            "192.0.2.1/32",
            "::/1",
            "2001:DB8::/32",
            "::ffff:192.0.2.0/120",
            "fc00::/7 , 10.0.0.0/8,172.16.0.0/12",
        ]) {
            const server = createServer(
                createAppOptions(
                    readConfig({ TRUST_PROXY: value }),
                    getDummyLogger(),
                ),
            )
            await server.ready()
            await server.close()
        }
    })
})
