import { equal, match } from "node:assert/strict"
import { suite, test } from "node:test"
import { getDummyLogger } from "@darthcav/ts-utils"
import type { FastifyBaseLogger } from "fastify"
import { createServer } from "../server.ts"

// ---------------------------------------------------------------------------
// The incoming-request log line, written in onRequest before the auth hook
// ---------------------------------------------------------------------------

/** A logger that records the string messages logged at debug. */
function captureDebug(lines: string[]): FastifyBaseLogger {
    const ignore = (): void => {}
    const logger: FastifyBaseLogger = {
        level: "debug",
        debug: (message: unknown): void => {
            if (typeof message === "string") {
                lines.push(message)
            }
        },
        info: ignore,
        error: ignore,
        warn: ignore,
        fatal: ignore,
        trace: ignore,
        silent: ignore,
        child: () => logger,
    }
    return logger
}

suite("logRequest", () => {
    test("logs the requests the auth hook rejects, without their query", async (t) => {
        const lines: string[] = []
        const server = createServer({
            logger: getDummyLogger(),
            locals: {},
            auth: { paths: ["/api/**"], verifyToken: async () => undefined },
            plugins: new Map(),
            routes: new Map([
                [
                    "API",
                    {
                        method: "GET",
                        url: "/api/items",
                        handler: async () => ({ reached: true }),
                    },
                ],
            ]),
            fastifyOptions: { loggerInstance: captureDebug(lines) },
        })
        t.after(() => server.close())

        const res = await server.inject("/api/items?token=secret")
        equal(res.statusCode, 401)
        const incoming = lines.filter((line) =>
            line.startsWith("Incoming request"),
        )
        equal(incoming.length, 1)
        match(
            incoming[0] ?? "",
            /^Incoming request \[[^\]]+\]: GET \/api\/items\?… HTTP\/1\.1 from 127\.0\.0\.1$/,
        )
    })
})
