import { doesNotMatch, equal, match, ok } from "node:assert/strict"
import { after, before, suite, test } from "node:test"
import { getDummyLogger } from "@darthcav/ts-utils"
import type { FastifyInstance } from "fastify"
import defaultPlugins from "../defaults/defaultPlugins.ts"
import defaultRoutes from "../defaults/defaultRoutes.ts"
import { startServer, withNodeEnv } from "./helpers.ts"

// ---------------------------------------------------------------------------
// Content-Security-Policy scoping suite
//
// The global Helmet CSP must be strict (no `'unsafe-inline'` in `script-src`),
// while Swagger UI (`/docs`) carries its own relaxed-but-safe CSP scoped to the
// route prefix via the swagger-ui `staticCSP` option.
// ---------------------------------------------------------------------------

suite("Content-Security-Policy [HTTP]", () => {
    const testLogger = getDummyLogger()

    const locals = {
        pkg: { name: "ts-http-server", version: "0.0.0", description: "Test" },
    }

    let base: string
    let server: FastifyInstance

    before(async () => {
        // docs: true so the /docs routes are registered whatever NODE_ENV is
        // (production would otherwise disable them).
        const plugins = defaultPlugins({ locals, docs: true })
        ;({ server, base } = await startServer({
            logger: testLogger,
            locals,
            plugins,
            routes: defaultRoutes(),
        }))
    })

    after(async () => {
        await server.close()
    })

    test("app routes get a strict CSP with no 'unsafe-inline' in script-src", async () => {
        const res = await fetch(`${base}/`)
        await res.text()
        const csp = res.headers.get("content-security-policy") ?? ""
        ok(csp.length > 0)
        // script-src is present and self-based, without unsafe-inline.
        match(csp, /script-src[^;]*'self'/)
        doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/)
    })

    test("every response denies the camera, geolocation and the microphone", async () => {
        for (const path of ["/", "/health", "/missing", "/docs/"]) {
            const res = await fetch(`${base}${path}`)
            await res.text()
            equal(
                res.headers.get("permissions-policy"),
                "camera=(), geolocation=(), microphone=()",
                path,
            )
        }
    })

    test("app routes load scripts, styles, and fonts from the server only", async () => {
        const res = await fetch(`${base}/`)
        await res.text()
        const csp = res.headers.get("content-security-policy") ?? ""
        match(csp, /(^|;)script-src 'self'(;|$)/)
        match(csp, /(^|;)font-src 'self'(;|$)/)
        match(csp, /(^|;)style-src 'self'(;|$)/)
        // No CDN, font service, or inline code anywhere.
        doesNotMatch(csp, /jsdelivr|googleapis|gstatic|'unsafe-inline'/)
    })

    test("/docs carries its own CSP and still renders", async () => {
        const res = await fetch(`${base}/docs/`)
        const body = await res.text()
        equal(res.status, 200)
        match(res.headers.get("content-type") ?? "", /text\/html/)
        const csp = res.headers.get("content-security-policy") ?? ""
        // Swagger UI's staticCSP is self-contained and also avoids unsafe-inline.
        match(csp, /default-src 'self'/)
        match(csp, /script-src 'self'/)
        doesNotMatch(csp, /'unsafe-inline'/)
        ok(body.includes("swagger-ui"))
    })
})

suite("Content-Security-Policy upgrade-insecure-requests [HTTP]", () => {
    const locals = {
        pkg: { name: "ts-http-server", version: "0.0.0", description: "Test" },
    }

    /** Returns the CSP of the home page with the plugins made under `nodeEnv`. */
    async function homeCsp(nodeEnv: string | undefined): Promise<string> {
        const plugins = await withNodeEnv(nodeEnv, () =>
            defaultPlugins({ locals }),
        )
        const { server } = await startServer({
            locals,
            plugins,
            routes: defaultRoutes(),
        })
        try {
            const res = await server.inject({ url: "/" })
            return String(res.headers["content-security-policy"] ?? "")
        } finally {
            await server.close()
        }
    }

    test("is kept in production", async () => {
        match(
            await homeCsp("production"),
            /(^|;)upgrade-insecure-requests(;|$)/,
        )
    })

    test("is left out outside production", async () => {
        for (const nodeEnv of [undefined, "development", "test"]) {
            const csp = await homeCsp(nodeEnv)
            match(csp, /(^|;)script-src 'self'(;|$)/)
            doesNotMatch(csp, /upgrade-insecure-requests/, String(nodeEnv))
        }
    })
})
