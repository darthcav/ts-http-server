import { deepEqual, equal } from "node:assert/strict"
import { after, before, suite, test } from "node:test"
import zlib from "node:zlib"
import { getDummyLogger } from "@darthcav/ts-utils"
import type { FastifyInstance, RouteOptions } from "fastify"
import defaultPlugins from "../defaults/defaultPlugins.ts"
import { startServer } from "./helpers.ts"

// Each status tells an inflated body from one parsed as sent, so the tests
// need no spy on zlib or on @fastify/compress internals.
suite("request decompression [HTTP]", () => {
    let base: string
    let server: FastifyInstance

    const echo = (url: string, decompress?: RouteOptions["decompress"]) =>
        ({
            method: "POST",
            url,
            ...(decompress ? { decompress } : {}),
            handler: async (request) => request.body,
        }) satisfies RouteOptions

    before(async () => {
        ;({ server, base } = await startServer({
            logger: getDummyLogger(),
            plugins: defaultPlugins({ locals: {}, docs: false }),
            routes: new Map([
                ["OPT_IN", echo("/opt-in", {})],
                ["DEFAULT", echo("/default")],
            ]),
        }))
    })

    after(async () => {
        await server.close()
    })

    const send = (
        method: string,
        path: string,
        encoding: string,
        body: Buffer,
    ) =>
        fetch(`${base}${path}`, {
            method,
            headers: {
                "content-type": "application/json",
                "content-encoding": encoding,
            },
            body,
        })

    // A few hundred bytes to a few KiB that inflate to 16 MiB, past the
    // 1 MiB bodyLimit.
    const zeros = Buffer.alloc(16 * 1024 * 1024)
    const gzipBomb = zlib.gzipSync(zeros)
    const brotliBomb = zlib.brotliCompressSync(zeros, {
        params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 1 },
    })

    test("a route with decompress: {} accepts a gzip body", async () => {
        const res = await send(
            "POST",
            "/opt-in",
            "gzip",
            zlib.gzipSync(JSON.stringify({ a: 1 })),
        )
        equal(res.status, 200)
        deepEqual(await res.json(), { a: 1 })
    })

    test("a route with decompress: {} stops an inflating gzip bomb with 413", async () => {
        // The control for the bomb tests below: an inflated bomb answers 413.
        const res = await send("POST", "/opt-in", "gzip", gzipBomb)
        equal(res.status, 413)
    })

    test("a route with decompress: {} rejects a brotli body with 415", async () => {
        // Raised by the encoding check, before any decompressor is created.
        const res = await send(
            "POST",
            "/opt-in",
            "br",
            zlib.brotliCompressSync(JSON.stringify({ a: 1 })),
        )
        equal(res.status, 415)
    })

    test("a route without decompress does not inflate a gzip body", async () => {
        // Inflated, the body would be valid JSON and echo back with 200.
        const res = await send(
            "POST",
            "/default",
            "gzip",
            zlib.gzipSync(JSON.stringify({ a: 1 })),
        )
        equal(res.status, 400)
    })

    for (const [encoding, bomb] of [
        ["gzip", gzipBomb],
        ["br", brotliBomb],
    ] as const) {
        test(`the CORS preflight route does not inflate a ${encoding} compression bomb`, async () => {
            // Not 413: the body is parsed as sent, without inflating it.
            const res = await send("OPTIONS", "/any/path", encoding, bomb)
            equal(res.status, 400)
        })
    }
})
