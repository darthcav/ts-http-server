import { equal, ok } from "node:assert/strict"
import { suite, test } from "node:test"
import { getDummyLogger } from "@darthcav/ts-utils"
import { type FastifyRequest, LogController } from "fastify"
import defaultFastifyOptions from "../defaults/defaultFastifyOptions.ts"

const testLogger = getDummyLogger()

suite("defaultFastifyOptions", () => {
    test("disables proxy trust by default", () => {
        const opts = defaultFastifyOptions(testLogger)
        equal(opts.trustProxy, false)
    })

    test("disables Fastify's built-in per-request logging", () => {
        const opts = defaultFastifyOptions(testLogger)
        ok(opts.logController instanceof LogController)
        equal(opts.logController.isLogDisabled({} as FastifyRequest), true)
    })

    test("bounds the time a client has to send its request", () => {
        const opts = defaultFastifyOptions(testLogger)
        equal(opts.requestTimeout, 120_000)
    })

    test("provides a request id generator", () => {
        const opts = defaultFastifyOptions(testLogger)
        equal(typeof opts.genReqId, "function")
    })
})
