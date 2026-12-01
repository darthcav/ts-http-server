import { ok } from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { suite, test } from "node:test"

suite("Dockerfile", () => {
    const dockerfile = readFileSync(
        join(import.meta.dirname, "..", "..", "Dockerfile"),
        "utf8",
    )
    // The runtime stage: everything after the last FROM.
    const runtime = dockerfile.slice(dockerfile.lastIndexOf("\nFROM "))

    test("the runtime stage sets NODE_ENV=production", () => {
        ok(/^ENV NODE_ENV=production$/m.test(runtime))
    })
})
