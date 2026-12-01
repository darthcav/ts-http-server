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

    test("the runtime stage listens on every interface of the container", () => {
        ok(/^ENV HOST=0\.0\.0\.0$/m.test(runtime))
    })

    test("the base image is pinned by digest", () => {
        ok(
            /^FROM node:\d+-alpine@sha256:[0-9a-f]{64} AS node-base$/m.test(
                dockerfile,
            ),
        )
        ok(/^ARG BUILD_IMAGE=node-base$/m.test(dockerfile))
    })

    test("the runtime stage has a HEALTHCHECK on /health", () => {
        ok(/^HEALTHCHECK [^\n]*\\\n\s+CMD \[[^\n]*\/health/m.test(runtime))
    })

    test("the app files are copied with their owner, without a chown layer", () => {
        ok(/^COPY --from=build --chown=/m.test(runtime))
        ok(!/chown -R/.test(dockerfile))
    })

    test("the image does not ship .env.example", () => {
        ok(!dockerfile.includes(".env.example"))
    })
})
