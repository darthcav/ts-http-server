import { ok } from "node:assert/strict"
import { globSync } from "node:fs"
import { join } from "node:path"
import { suite, test } from "node:test"
import { pathToFileURL } from "node:url"

// ---------------------------------------------------------------------------
// Coverage only reports the modules a test loads, so a module no test imports
// would not count against the 100% threshold. Loading every module here puts
// each one in the report: an untested one then fails `npm run test:coverage`.
//
// `src/start.ts` is left out: importing it would start the server inside
// `main()`, which installs process handlers and exits the process. Its wiring
// is in `src/app.ts`, which is tested.
// ---------------------------------------------------------------------------

const srcDir = join(import.meta.dirname, "..")

// Filtered here rather than with `exclude` globs, so the separators of Windows
// paths do not matter.
const modules = globSync("**/*.ts", { cwd: srcDir }).filter(
    (module) => !module.startsWith("__tests__") && module !== "start.ts",
)

suite("every module under src/", () => {
    test("is loaded, so coverage reports it", async () => {
        ok(modules.includes("index.ts"))
        ok(modules.includes("app.ts"))
        for (const module of modules) {
            await import(pathToFileURL(join(srcDir, module)).href)
        }
    })
})
