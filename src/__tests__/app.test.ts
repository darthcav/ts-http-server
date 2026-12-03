import { deepEqual, equal, match, ok } from "node:assert/strict"
import { suite, test } from "node:test"
import { getDummyLogger } from "@darthcav/ts-utils"
import { getLogger, type LogRecord, reset } from "@logtape/logtape"
import pkg from "../../package.json" with { type: "json" }
import { createAppOptions } from "../app.ts"
import { type AppConfig, readConfig } from "../config.ts"
import { createServer } from "../server.ts"
import {
    captureLogs,
    isHealthReport,
    messageOf,
    readJson,
    startServer,
} from "./helpers.ts"

// ---------------------------------------------------------------------------
// The wiring of src/start.ts, which coverage leaves out
// ---------------------------------------------------------------------------

const minimal: AppConfig = {
    host: "localhost",
    port: 8888,
    nodeEnv: "staging",
    warnings: [],
}

const full: AppConfig = {
    ...minimal,
    authPaths: ["/api/**"],
    authRealm: "my-realm",
    keycloakAuth: {
        url: "https://keycloak.example",
        realm: "my-realm",
        clientId: "my-client",
    },
    trustProxy: "10.0.0.0/8",
    docs: true,
}

suite("createAppOptions", () => {
    test("builds the locals, plugins and routes of a minimal configuration", () => {
        const logger = getDummyLogger()
        const options = createAppOptions(minimal, logger)

        equal(options.logger, logger)
        deepEqual(options.locals, { pkg })
        equal(options.auth, undefined)
        ok(options.plugins.has("@fastify/static"))
        ok(options.routes.has("HEALTH"))
        equal(options.fastifyOptions, undefined)
    })

    test("passes the auth, Keycloak, proxy and docs settings on", () => {
        const options = createAppOptions(full, getDummyLogger())

        deepEqual(options.locals, { pkg })
        deepEqual(options.auth?.paths, ["/api/**"])
        equal(options.auth?.realm, "my-realm")
        // The Keycloak verifier.
        equal(options.auth?.verifyToken.name, "verifyToken")
        deepEqual(options.fastifyOptions, { trustProxy: "10.0.0.0/8" })
        // docs: true adds Swagger whatever NODE_ENV is.
        ok(options.plugins.has("@fastify/swagger"))
    })

    test("rejects every token when the auth paths come without Keycloak", async () => {
        const { auth } = createAppOptions(
            { ...minimal, authPaths: ["/api/**"] },
            getDummyLogger(),
        )

        deepEqual(auth?.paths, ["/api/**"])
        equal(auth?.realm, undefined)
        equal(await auth?.verifyToken("Bearer anything"), undefined)
    })

    test("logs each configuration warning", async (t) => {
        const records: LogRecord[] = []
        await captureLogs(records, "warning")
        t.after(() => reset())
        createAppOptions(
            { ...minimal, warnings: ["one", "two"] },
            getLogger(["test-app"]),
        )

        deepEqual(
            records.map((record) => [record.level, messageOf(record)]),
            [
                ["warning", "Configuration warning: one"],
                ["warning", "Configuration warning: two"],
            ],
        )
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
