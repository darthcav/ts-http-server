import { ok } from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { suite, test } from "node:test"
import { fileURLToPath } from "node:url"

// ---------------------------------------------------------------------------
// Vendored Bootstrap suite
//
// `npm run vendor` copies Bootstrap's CSS from the `bootstrap` devDependency
// to `src/public/vendor/bootstrap/`, which the package and the container image
// ship. These tests fail when the copy no longer matches the installed
// package, e.g. after Dependabot updated it.
// ---------------------------------------------------------------------------

const vendorDir = join(
    import.meta.dirname,
    "..",
    "public",
    "vendor",
    "bootstrap",
)

suite("vendored Bootstrap", () => {
    for (const [file, source] of [
        ["bootstrap.min.css", "bootstrap/dist/css/bootstrap.min.css"],
        ["LICENSE", "bootstrap/LICENSE"],
    ] as const) {
        test(`${file} matches the installed bootstrap package`, () => {
            const installed = readFileSync(
                fileURLToPath(import.meta.resolve(source)),
            )
            ok(
                readFileSync(join(vendorDir, file)).equals(installed),
                `src/public/vendor/bootstrap/${file} differs from ${source}: run \`npm run vendor\``,
            )
        })
    }
})
