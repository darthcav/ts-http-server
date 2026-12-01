import { equal, match, ok } from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, suite, test } from "node:test"
import { configure, getLogger, type LogRecord, reset } from "@logtape/logtape"
import type { FastifyInstance } from "fastify"
import defaultPlugins from "../defaults/defaultPlugins.ts"
import defaultRoutes from "../defaults/defaultRoutes.ts"
import { listen } from "./helpers.ts"

/** Text that would reveal the server's files or the template engine. */
const INTERNALS = /ejs|ENOENT|src[\\/]views|Cannot read properties/

suite("error page without locals.pkg [HTTP]", () => {
    const port = 19017
    let server: FastifyInstance

    before(async () => {
        const locals = { port }
        server = await listen({
            logger: getLogger(["test-app"]),
            locals,
            plugins: defaultPlugins({ locals, docs: false }),
            routes: defaultRoutes(),
        })
    })

    after(async () => {
        await server.close()
    })

    test("GET /missing (text/html) → 404 HTML error page", async () => {
        const res = await fetch(`http://localhost:${port}/missing`, {
            headers: { accept: "text/html" },
        })
        const body = await res.text()
        equal(res.status, 404)
        equal(res.headers.get("content-type"), "text/html; charset=utf-8")
        match(body, /<!doctype html>/i)
        ok(!INTERNALS.test(body))
    })
})

suite("error page that fails to render [HTTP]", () => {
    const port = 19018
    const records: LogRecord[] = []
    let server: FastifyInstance
    let baseDir: string

    before(async () => {
        // A baseDir whose views folder has no _error.ejs.
        baseDir = mkdtempSync(join(tmpdir(), "ts-http-server-error-page-"))
        mkdirSync(join(baseDir, "src", "views"), { recursive: true })
        mkdirSync(join(baseDir, "src", "public"), { recursive: true })
        writeFileSync(join(baseDir, "src", "views", "index.ejs"), "<p>home</p>")
        await configure({
            sinks: {
                memory: (record: LogRecord) => {
                    records.push(record)
                },
            },
            loggers: [
                { category: [], sinks: ["memory"], lowestLevel: "error" },
                {
                    category: ["logtape", "meta"],
                    sinks: [],
                    parentSinks: "override",
                },
            ],
            reset: true,
        })
        const locals = { port, pkg: { name: "app" } }
        server = await listen({
            logger: getLogger(["test-app"]),
            locals,
            plugins: defaultPlugins({ locals, baseDir, docs: false }),
            routes: defaultRoutes(),
        })
    })

    after(async () => {
        await server.close()
        await reset()
        rmSync(baseDir, { recursive: true, force: true })
    })

    test("GET /missing (text/html) → 404 plain text, without internals", async () => {
        const res = await fetch(`http://localhost:${port}/missing`, {
            headers: { accept: "text/html" },
        })
        const body = await res.text()
        equal(res.status, 404)
        match(res.headers.get("content-type") ?? "", /^text\/plain/)
        equal(body, "Not Found :: Not Found")
        ok(!INTERNALS.test(body))
    })

    test("logs the render failure", () => {
        const messages = records
            .map((record) => record.message.join(""))
            .filter((message) =>
                message.startsWith("Error page rendering failed: "),
            )
        equal(messages.length, 1)
        match(messages[0] ?? "", /_error\.ejs/)
    })
})
