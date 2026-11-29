import { equal } from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, suite, test } from "node:test"
import { getDummyLogger } from "@darthcav/ts-utils"
import type { FastifyInstance } from "fastify"
import defaultPlugins from "../defaults/defaultPlugins.ts"
import { listen } from "./helpers.ts"

// ---------------------------------------------------------------------------
// Static files suite
//
// `@fastify/static` 11 ignores dotfiles by default (`dotfiles: "ignore"`), so
// files such as `.env` or `.git/config` left in `src/public/` answer 404.
// ---------------------------------------------------------------------------

suite("@fastify/static [HTTP]", () => {
    const testLogger = getDummyLogger()

    const locals = {
        pkg: { name: "ts-http-server", version: "0.0.0", description: "Test" },
    }

    const port = 19012
    const base = `http://localhost:${port}`
    let baseDir: string
    let server: FastifyInstance

    before(async () => {
        baseDir = mkdtempSync(join(tmpdir(), "ts-http-server-static-"))
        const publicDir = join(baseDir, "src", "public")
        mkdirSync(join(publicDir, ".well-known"), { recursive: true })
        writeFileSync(join(publicDir, "visible.txt"), "visible")
        writeFileSync(join(publicDir, ".env"), "SECRET=1")
        writeFileSync(join(publicDir, ".well-known", "security.txt"), "x")

        server = await listen({
            logger: testLogger,
            locals: { ...locals, port },
            plugins: defaultPlugins({ locals, baseDir, docs: false }),
            routes: new Map(),
        })
    })

    after(async () => {
        await server.close()
        rmSync(baseDir, { recursive: true, force: true })
    })

    test("serves the files in src/public/", async () => {
        const res = await fetch(`${base}/visible.txt`)
        equal(res.status, 200)
        equal(await res.text(), "visible")
    })

    test("does not serve dotfiles", async () => {
        const res = await fetch(`${base}/.env`)
        await res.text()
        equal(res.status, 404)
    })

    test("does not serve files in hidden directories", async () => {
        const res = await fetch(`${base}/.well-known/security.txt`)
        await res.text()
        equal(res.status, 404)
    })
})
