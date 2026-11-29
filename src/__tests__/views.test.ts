import { doesNotMatch, match } from "node:assert/strict"
import { join } from "node:path"
import { suite, test } from "node:test"
import Ejs from "ejs"

const viewsDir = join(import.meta.dirname, "..", "views")
const pkg = { name: "app", version: "1.2.3", description: "Test" }

function render(view: string, data: Record<string, unknown>): Promise<string> {
    return Ejs.renderFile(join(viewsDir, view), { pkg, ...data })
}

suite("views", () => {
    test("index.ejs links to the docs only when they are enabled", async () => {
        const page = { menu_name: "index", header: "Welcome page" }
        match(
            await render("index.ejs", { ...page, docs: true }),
            /href="\/docs\/"/,
        )
        doesNotMatch(
            await render("index.ejs", { ...page, docs: false }),
            /href="\/docs\/"/,
        )
    })

    test("the menu links Home to / and marks the current page", async () => {
        const index = await render("index.ejs", {
            menu_name: "index",
            header: "Welcome page",
            docs: false,
        })
        match(index, /class="nav-link active" aria-current="page" href="\/"/)

        const error = await render("_error.ejs", {
            menu_name: "",
            header: "HTTP error 404 (Not Found)",
            uri: "/missing",
            status: 404,
            message: "Not Found",
        })
        match(error, /class="nav-link" href="\/">Home</)
        doesNotMatch(error, /\.html"/)
    })

    test("the navbar toggler uses Bootstrap 5 data attributes", async () => {
        const index = await render("index.ejs", {
            menu_name: "index",
            header: "Welcome page",
            docs: false,
        })
        match(
            index,
            /data-bs-toggle="collapse" data-bs-target="#navbarCollapse"/,
        )
        doesNotMatch(index, / data-(toggle|target)=/)
    })
})
