import { deepEqual, ok } from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { suite, test } from "node:test"

suite("Containerfile", () => {
    const containerfile = readFileSync(
        join(import.meta.dirname, "..", "..", "Containerfile"),
        "utf8",
    )
    // The runtime stage: everything after the last FROM.
    const runtime = containerfile.slice(containerfile.lastIndexOf("\nFROM "))

    test("the runtime stage sets NODE_ENV=production", () => {
        ok(/^ENV NODE_ENV=production$/m.test(runtime))
    })

    test("the runtime stage listens on every interface of the container", () => {
        ok(/^ENV HOST=0\.0\.0\.0$/m.test(runtime))
    })

    test("the base image is fully qualified and pinned by digest", () => {
        ok(
            /^FROM docker\.io\/library\/node:\d+-alpine@sha256:[0-9a-f]{64} AS node-base$/m.test(
                containerfile,
            ),
        )
        ok(/^ARG BUILD_IMAGE=node-base$/m.test(containerfile))
    })

    test("has no HEALTHCHECK, which the OCI image format would drop", () => {
        ok(!/^HEALTHCHECK /m.test(containerfile))
    })

    test("the app files are copied with their owner, without a chown layer", () => {
        ok(/^COPY --from=build --chown=/m.test(runtime))
        ok(!/chown -R/.test(containerfile))
    })

    // The build stage: from the FROM of the build to the runtime FROM.
    const build = containerfile.slice(
        containerfile.indexOf("\nFROM ${BUILD_IMAGE} AS build"),
        containerfile.lastIndexOf("\nFROM "),
    )

    test("the build stage copies only the files the server needs", () => {
        const sources = [...build.matchAll(/^COPY (?!--)(.+) \S+$/gm)].flatMap(
            (match) => match[1]?.split(" ") ?? [],
        )
        deepEqual(sources.sort(), [
            "LICENSE",
            "README.md",
            "package-lock.json",
            "package.json",
            "src",
        ])
    })

    test("the build stage removes the tests, whatever the ignore file", () => {
        ok(/&& rm -rf src\/__tests__$/m.test(build))
        ok(build.indexOf("rm -rf src/__tests__") > build.indexOf("COPY src"))
    })

    test("the image does not ship .env.example", () => {
        ok(!containerfile.includes(".env.example"))
    })
})
