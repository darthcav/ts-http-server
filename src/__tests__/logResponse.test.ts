import { doesNotMatch, equal, match } from "node:assert/strict"
import { Readable } from "node:stream"
import { after, before, suite, test } from "node:test"
import Fastify, {
    type FastifyBaseLogger,
    type FastifyInstance,
    type InjectOptions,
    LogController,
} from "fastify"
import logResponse from "../hooks/logResponse.ts"

// ---------------------------------------------------------------------------
// A Fastify instance with the hook and a logger that keeps the access-log
// lines (the string messages; Fastify's own records are objects)
// ---------------------------------------------------------------------------

type Captured = { level: "info" | "error"; line: string }

/** A logger that records the string messages logged at info and error. */
function captureLogger(captured: Captured[]): FastifyBaseLogger {
    const keep =
        (level: Captured["level"]) =>
        (message: unknown): void => {
            if (typeof message === "string") {
                captured.push({ level, line: message })
            }
        }
    const ignore = (): void => {}
    const logger: FastifyBaseLogger = {
        level: "info",
        info: keep("info"),
        error: keep("error"),
        warn: ignore,
        debug: ignore,
        fatal: ignore,
        trace: ignore,
        silent: ignore,
        child: () => logger,
    }
    return logger
}

suite("logResponse access logging", () => {
    const captured: Captured[] = []
    let app: FastifyInstance

    before(async () => {
        app = Fastify({
            loggerInstance: captureLogger(captured),
            logController: new LogController({ disableRequestLogging: true }),
        })
        app.addHook("onResponse", logResponse)
        app.get("/", async () => "hello")
        app.get("/empty", async (_request, reply) => reply.code(204).send())
        // A stream keeps the Content-Length a handler sets, valid or not.
        app.get("/sized", async (request, reply) => {
            const { length } = request.query as { length: string }
            reply.header("content-length", JSON.parse(length))
            return Readable.from([])
        })
        app.get("/error", async () => {
            throw new Error("boom")
        })
        await app.ready()
    })

    after(async () => {
        await app.close()
    })

    /** Sends a request and returns the access-log lines it produced. */
    async function logFor(options: InjectOptions): Promise<Captured[]> {
        captured.length = 0
        await app.inject(options)
        return captured.filter(({ line }) => line.includes(" -- "))
    }

    test("logs one info line with the size for a 2xx response", async () => {
        const logs = await logFor({
            url: "/",
            headers: { referer: "https://a.example/", "user-agent": "ua" },
        })
        equal(logs.length, 1)
        equal(logs[0]?.level, "info")
        match(
            logs[0]?.line ?? "",
            /^127\.0\.0\.1 -- GET \/ HTTP\/1\.1 200 5 \d+ms "https:\/\/a\.example\/" "ua"$/,
        )
    })

    test("logs a HEAD request and a 204 response", async () => {
        const head = await logFor({ method: "HEAD", url: "/" })
        match(head[0]?.line ?? "", / -- HEAD \/ HTTP\/1\.1 200 /)
        const empty = await logFor({ url: "/empty" })
        equal(empty[0]?.level, "info")
        match(empty[0]?.line ?? "", / -- GET \/empty HTTP\/1\.1 204 - /)
    })

    test("logs the size only for a valid Content-Length", async () => {
        const cases: [length: unknown, size: string][] = [
            ["0", "0"],
            [0, "0"],
            ["abc", "-"],
            ["0x10", "-"],
            ["1e3", "-"],
            [" ", "-"],
            ["-1", "-"],
            [-1, "-"],
            [1.5, "-"],
            [["3", "3"], "-"],
        ]
        for (const [length, size] of cases) {
            const [log] = await logFor({
                url: "/sized",
                query: { length: JSON.stringify(length) },
            })
            match(
                log?.line ?? "",
                new RegExp(` -- GET /sized\\?… HTTP/1\\.1 200 ${size} \\d+ms `),
                `Content-Length ${JSON.stringify(length)}`,
            )
        }
    })

    test("logs 4xx and 5xx responses at error", async () => {
        const missing = await logFor({ url: "/missing" })
        equal(missing[0]?.level, "error")
        match(missing[0]?.line ?? "", / -- GET \/missing HTTP\/1\.1 404 /)
        const failed = await logFor({ url: "/error" })
        equal(failed[0]?.level, "error")
        match(failed[0]?.line ?? "", / -- GET \/error HTTP\/1\.1 500 /)
    })

    test("escapes CR/LF in Referer and User-Agent, so no line is forged", async () => {
        const [log] = await logFor({
            url: "/",
            headers: {
                referer: "not a url\r\n127.0.0.1 -- GET /admin",
                "user-agent": "ua\nINJECTED",
            },
        })
        const line = log?.line ?? ""
        doesNotMatch(line, /[\r\n]/)
        match(
            line,
            /"not a url\\r\\n127\.0\.0\.1 -- GET \/admin" "ua\\nINJECTED"/,
        )
    })

    test("logs the URL with its percent-encoding, % doubled for LogTape", async () => {
        const [log] = await logFor({ url: "/path%0D%0Afake-line" })
        match(log?.line ?? "", / GET \/path%%0D%%0Afake-line HTTP\/1\.1 404 /)
    })

    test("logs the address only when request.ip is a valid IP", async () => {
        const [v6] = await logFor({ url: "/", remoteAddress: "::1" })
        const [forged] = await logFor({
            url: "/",
            remoteAddress: "10.9.9.9 -- GET /admin",
        })
        match(v6?.line ?? "", /^::1 -- GET \/ /)
        match(forged?.line ?? "", /^- -- GET \/ /)
    })

    test("logs the path of the URL and of the Referer, without their queries", async () => {
        const [log] = await logFor({
            url: "/reset?token=secret",
            headers: {
                referer: "https://user:pw@app.example/mail?email=a%40b.example",
            },
        })
        const line = log?.line ?? ""
        match(
            line,
            / GET \/reset\?… HTTP\/1\.1 404 .* "https:\/\/app\.example\/mail" /,
        )
        doesNotMatch(line, /secret|email|pw/)
    })

    test("renders a dash when Referer is absent", async () => {
        const [log] = await logFor({ url: "/" })
        match(log?.line ?? "", / "-" "[^"]*"$/)
    })
})
