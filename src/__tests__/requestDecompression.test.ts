import { deepEqual, equal } from "node:assert/strict"
import { after, before, mock, suite, test } from "node:test"
import zlib from "node:zlib"
import { getDummyLogger } from "@darthcav/ts-utils"
import type { FastifyInstance, RouteOptions } from "fastify"
import defaultPlugins from "../defaults/defaultPlugins.ts"
import { listen } from "./helpers.ts"

suite("request decompression [HTTP]", () => {
    const port = 19015
    const base = `http://localhost:${port}`
    let server: FastifyInstance
    // @fastify/compress takes the zlib factories when it registers, so they
    // are mocked (calling through) before the server starts.
    const gunzip = mock.method(zlib, "createGunzip")
    const brotli = mock.method(zlib, "createBrotliDecompress")

    const echo = (url: string, decompress?: RouteOptions["decompress"]) =>
        ({
            method: "POST",
            url,
            ...(decompress ? { decompress } : {}),
            handler: async (request) => request.body,
        }) satisfies RouteOptions

    before(async () => {
        server = await listen({
            logger: getDummyLogger(),
            locals: { port },
            plugins: defaultPlugins({ locals: {}, docs: false }),
            routes: new Map([
                ["OPT_IN", echo("/opt-in", {})],
                ["DEFAULT", echo("/default")],
            ]),
        })
    })

    after(async () => {
        await server.close()
        mock.restoreAll()
    })

    // The responses stay uncompressed: fetch would decompress them with the
    // same zlib factories in this process, and count as server calls.
    const post = (path: string, encoding: string, body: Buffer) =>
        fetch(`${base}${path}`, {
            method: "POST",
            headers: {
                "accept-encoding": "identity",
                "content-type": "application/json",
                "content-encoding": encoding,
            },
            body,
        })

    test("a route with decompress: {} accepts a gzip body", async () => {
        const res = await post(
            "/opt-in",
            "gzip",
            zlib.gzipSync(JSON.stringify({ a: 1 })),
        )
        equal(res.status, 200)
        deepEqual(await res.json(), { a: 1 })
    })

    test("a route with decompress: {} rejects a brotli body with 415", async () => {
        const calls = brotli.mock.callCount()
        const res = await post(
            "/opt-in",
            "br",
            zlib.brotliCompressSync(JSON.stringify({ a: 1 })),
        )
        equal(res.status, 415)
        equal(brotli.mock.callCount(), calls)
    })

    test("a route without decompress does not inflate a gzip body", async () => {
        const calls = gunzip.mock.callCount()
        const res = await post(
            "/default",
            "gzip",
            zlib.gzipSync(JSON.stringify({ a: 1 })),
        )
        equal(res.status, 400)
        equal(gunzip.mock.callCount(), calls)
    })

    test("the CORS preflight route does not inflate a compression bomb", async () => {
        const calls = brotli.mock.callCount()
        // A few hundred bytes that inflate to 16 MiB, past the 1 MiB bodyLimit.
        const bomb = zlib.brotliCompressSync(Buffer.alloc(16 * 1024 * 1024), {
            params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 1 },
        })
        const res = await fetch(`${base}/any/path`, {
            method: "OPTIONS",
            headers: {
                "accept-encoding": "identity",
                "content-type": "application/json",
                "content-encoding": "br",
            },
            body: bomb,
        })
        // Not 413: the body is parsed as sent, without inflating it.
        equal(res.status, 400)
        equal(brotli.mock.callCount(), calls)
    })
})
