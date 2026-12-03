import { equal, match } from "node:assert/strict"
import { after, before, suite, test } from "node:test"
import { getLogger, type LogRecord, reset } from "@logtape/logtape"
import { createServer } from "../server.ts"
import { captureLogs, messageOf } from "./helpers.ts"

// ---------------------------------------------------------------------------
// The incoming-request log line, written in onRequest before the auth hook
// ---------------------------------------------------------------------------

suite("logRequest", () => {
    const records: LogRecord[] = []

    before(async () => {
        await captureLogs(records, "debug")
    })

    after(async () => {
        await reset()
    })

    test("logs the requests the auth hook rejects, without their query", async (t) => {
        const server = createServer({
            logger: getLogger(["test-app"]),
            locals: {},
            verifyToken: async () => undefined,
            plugins: new Map(),
            routes: new Map([
                [
                    "API",
                    {
                        method: "GET",
                        url: "/api/items",
                        config: { auth: true },
                        handler: async () => ({ reached: true }),
                    },
                ],
            ]),
        })
        t.after(() => server.close())

        const res = await server.inject("/api/items?token=secret")
        equal(res.statusCode, 401)
        const incoming = records.filter((record) =>
            messageOf(record).startsWith("Incoming request"),
        )
        equal(incoming.length, 1)
        equal(incoming[0]?.level, "debug")
        match(
            incoming.map(messageOf).join("\n"),
            /^Incoming request \[[^\]]+\]: GET \/api\/items\?… HTTP\/1\.1 from 127\.0\.0\.1$/,
        )
    })
})
