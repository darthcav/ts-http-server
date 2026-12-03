import { equal } from "node:assert/strict"
import { request } from "node:http"
import { after, before, suite, test } from "node:test"
import {
    configure,
    getLogger,
    getTextFormatter,
    type LogRecord,
    reset,
} from "@logtape/logtape"
import type {
    FastifyInstance,
    FastifyServerOptions,
    RouteOptions,
} from "fastify"
import escapeLogText from "../escapeLogText.ts"
import { createServer } from "../server.ts"
import type { PluginEntry } from "../types.ts"
import { startServer } from "./helpers.ts"

/** A backslash, to spell out the escapes the function writes. */
const BS = "\\"

suite("escapeLogText", () => {
    test("escapes CR, LF, other control characters and ANSI sequences", () => {
        equal(
            escapeLogText("a\r\nb\x00c\x1b[31md\x85"),
            `a${BS}r${BS}nb${BS}x00c${BS}x1b[31md${BS}x85`,
        )
    })

    test("escapes the Unicode line and paragraph separators", () => {
        equal(escapeLogText("a\u{2028}b\u{2029}c"), `a${BS}u2028b${BS}u2029c`)
    })

    test("doubles braces and percent signs", () => {
        equal(escapeLogText("/x{y}%s%%"), "/x{{y}}%%s%%%%")
    })

    test("leaves ordinary text and tabs alone", () => {
        equal(escapeLogText("GET /a?b=c\td"), "GET /a?b=c\td")
    })
})

// ---------------------------------------------------------------------------
// The log lines as LogTape renders them, through the Fastify adapter
// ---------------------------------------------------------------------------

suite("log lines with client input [HTTP]", () => {
    let port: number
    let base: string
    const formatter = getTextFormatter()
    const lines: string[] = []
    let server: FastifyInstance

    const routes = new Map<string, RouteOptions>([
        [
            "SETTINGS",
            {
                method: "POST",
                url: "/settings",
                schema: {
                    body: {
                        type: "object",
                        additionalProperties: { type: "string" },
                    },
                },
                handler: async () => ({ ok: true }),
            },
        ],
        [
            "ITEM",
            {
                method: "GET",
                url: "/items/:id",
                handler: async (request) => {
                    const { id } = request.params as { id: string }
                    throw new Error(`Item ${id} not found`)
                },
            },
        ],
    ])

    before(async () => {
        await configure({
            sinks: {
                memory: (record: LogRecord) => {
                    lines.push(formatter(record))
                },
            },
            loggers: [
                { category: [], sinks: ["memory"], lowestLevel: "debug" },
                {
                    category: ["logtape", "meta"],
                    sinks: [],
                    parentSinks: "override",
                },
            ],
            reset: true,
        })
        ;({ server, base, port } = await startServer({
            logger: getLogger(["test-app"]),
            plugins: new Map<string, PluginEntry>(),
            routes,
        }))
    })

    after(async () => {
        await server.close()
        await reset()
    })

    /** The rendered records that mention `marker`. */
    const linesWith = (marker: string): string[] =>
        lines.filter((line) => line.includes(marker))

    test("a client error message cannot add a log record", async () => {
        const res = await fetch(`${base}/settings`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            // An object, which AJV cannot coerce to the string the schema wants.
            body: JSON.stringify({ "x\nFORGED-A {reqId}": {} }),
        })
        equal(res.status, 400)
        const [line, ...rest] = linesWith("FORGED-A")
        equal(rest.length, 0)
        // One physical line, with the client's text rendered literally.
        equal(line?.trimEnd().split("\n").length, 1)
        equal(line?.includes(`x${BS}nFORGED-A {reqId}`), true)
    })

    test("a server error message cannot add a log record", async () => {
        const res = await fetch(`${base}/items/abc%0AFORGED-B%7Bx%7D`)
        equal(res.status, 500)
        const [line, ...rest] = linesWith("Unhandled error: Error: Item")
        equal(rest.length, 0)
        equal(line?.trimEnd().split("\n").length, 1)
        equal(line?.includes(`Item abc${BS}nFORGED-B{x} not found`), true)
    })

    test("the access log renders the URL, Referer and User-Agent literally", async () => {
        // node:http sends the braces as is, where fetch would encode them.
        const status = await new Promise<number | undefined>((resolve) => {
            request(
                {
                    port,
                    path: "/x{y}%25s",
                    headers: {
                        // Not a URL, so the access log keeps it as is.
                        referer: "ref {{x}}%%41",
                        "user-agent": `probe {*} {reqId} %s "q" ${BS} ACCESS`,
                    },
                },
                (res) => {
                    res.resume()
                    res.on("end", () => resolve(res.statusCode))
                },
            ).end()
        })
        equal(status, 404)
        const [line, ...rest] = linesWith("ACCESS")
        equal(rest.length, 0)
        equal(line?.includes("-- GET /x{y}%25s HTTP/1.1 404 "), true)
        equal(
            line?.includes(
                `"ref {{x}}%%41" "probe {*} {reqId} %s ${BS}"q${BS}" ${BS}${BS} ACCESS"`,
            ),
            true,
        )
    })

    /** A server whose request IDs come from `fastifyOptions`. */
    const idServer = (fastifyOptions: FastifyServerOptions): FastifyInstance =>
        createServer({
            logger: getLogger(["test-app"]),
            locals: {},
            plugins: [],
            routes: [],
            fastifyOptions,
        })

    test("the access log renders a request ID from a header literally", async (t) => {
        const server = idServer({ requestIdHeader: "x-request-id" })
        t.after(() => server.close())
        await server.inject({
            url: "/",
            headers: { "x-request-id": "{reqId}%s REQID-A" },
        })
        const [line, ...rest] = linesWith("REQID-A")
        equal(rest.length, 0)
        equal(
            line?.includes("Incoming request [{reqId}%s REQID-A]: GET /"),
            true,
        )
    })

    test("a generated request ID cannot add a log record", async (t) => {
        const server = idServer({ genReqId: () => "id\nFORGED-C" })
        t.after(() => server.close())
        await server.inject({ url: "/" })
        const [line, ...rest] = linesWith("FORGED-C")
        equal(rest.length, 0)
        equal(line?.trimEnd().split("\n").length, 1)
        equal(
            line?.includes(`Incoming request [id${BS}nFORGED-C]: GET /`),
            true,
        )
    })
})
