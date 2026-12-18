import { deepEqual, doesNotMatch, match, ok } from "node:assert/strict"
import { existsSync } from "node:fs"
import { join } from "node:path"
import process from "node:process"
import { suite, test } from "node:test"
import Ejs from "ejs"
import Fastify from "fastify"
import defaultPlugins from "../defaults/defaultPlugins.ts"

const publicDir = join(import.meta.dirname, "..", "public")
const pkg = { name: "app", version: "1.2.3", description: "Test" }
// The view data of the INDEX route and of defaultErrorHandler.
const index = { menu_name: "index", header: "Welcome page" }
const error = {
    menu_name: "",
    header: "HTTP error 404 (Not Found)",
    uri: "/missing",
    status: 404,
    message: "Not Found",
}

/**
 * Renders a view through `@fastify/view` with the options of
 * {@link defaultPlugins}, so the layout applies as it does in a server.
 */
async function render(
    view: string,
    data: Record<string, unknown>,
    docs = false,
): Promise<string> {
    const entry = defaultPlugins({ locals: { pkg }, docs }).get("@fastify/view")
    ok(entry)
    const app = Fastify()
    try {
        await app.register(entry.plugin, entry.opts ?? {}).ready()
        return await app.view(view, data)
    } finally {
        await app.close()
    }
}

suite("views", () => {
    test("the views render inside layout.ejs", async () => {
        for (const page of [
            await render("index.ejs", index),
            await render("_error.ejs", error),
        ]) {
            match(page, /^<!doctype html>/)
            match(page, /<main [^>]*>\s*<section[\s\S]*<h1[\s\S]*<\/main>/)
        }
        match(
            await render("index.ejs", index),
            /<title>Welcome page · app<\/title>/,
        )
    })

    test("index.ejs links to the docs only when they are enabled", async () => {
        match(await render("index.ejs", index, true), /href="\/docs\/"/)
        doesNotMatch(await render("index.ejs", index, false), /href="\/docs\/"/)
    })

    test("index.ejs shows the runtime paths outside production only", async () => {
        const paths = [process.execPath, process.cwd()].map(
            (path) => `>${Ejs.escapeXML(path)}</dd>`,
        )
        const development = await render("index.ejs", {
            ...index,
            production: false,
        })
        const production = await render("index.ejs", {
            ...index,
            production: true,
        })
        for (const path of paths) {
            ok(development.includes(path))
            ok(!production.includes(path))
        }
        for (const label of ["Node.js", "Process ID"]) {
            ok(production.includes(`>${label}</dt>`))
        }
        ok(!production.includes(">Node binary</dt>"))
        ok(!production.includes(">Working directory</dt>"))
    })

    test("the menu links Home to / and marks the current page", async () => {
        match(
            await render("index.ejs", index),
            /class="nav-link active" aria-current="page" href="\/">Home</,
        )
        const page = await render("_error.ejs", error)
        match(page, /class="nav-link" href="\/">Home</)
        doesNotMatch(page, /aria-current/)
    })

    test("the navbar has a color mode button, hidden until the script runs", async () => {
        const page = await render("index.ejs", index)
        match(
            page,
            /<button type="button" class="nav-link" id="color-mode" hidden>/,
        )
        match(page, /<span id="color-mode-label">Auto<\/span>/)
        // One icon per mode, from partials/color-mode-icons.ejs.
        deepEqual(
            Array.from(page.matchAll(/<svg data-mode="(\w+)"/g), (m) => m[1]),
            ["auto", "light", "dark"],
        )
    })

    test("_error.ejs shows the status, the message, and the escaped path", async () => {
        const page = await render("_error.ejs", {
            ...error,
            uri: "/<script>alert(1)</script>",
        })
        match(page, />404</)
        match(page, />Not Found</)
        match(page, /\/&lt;script&gt;alert\(1\)&lt;\/script&gt;/)
        doesNotMatch(page, /<script>alert/)
    })

    test("the pages load their assets from src/public/ only", async () => {
        const page = await render("index.ejs", index, true)
        const assets = Array.from(
            page.matchAll(/<(?:link|script) [^>]*(?:href|src)="([^"]*)"/g),
            (found) => found[1] ?? "",
        )
        deepEqual(assets, [
            "/js/color-mode.js",
            "/favicon.ico",
            "/vendor/bootstrap/bootstrap.min.css",
        ])
        for (const asset of assets) {
            ok(existsSync(join(publicDir, asset)), `${asset} is missing`)
        }
        doesNotMatch(page, /https?:\/\//)
    })

    test("the pages have no inline styles or scripts, which the CSP blocks", async () => {
        for (const page of [
            await render("index.ejs", index, true),
            await render("_error.ejs", error),
        ]) {
            doesNotMatch(page, /<style|\sstyle=|\son[a-z]+=/)
            doesNotMatch(page, /<script(?![^>]*\ssrc=)/)
        }
    })
})
