import { equal } from "node:assert/strict"
import { suite, test } from "node:test"
import { logPath, logReferer } from "../hooks/logUrl.ts"

suite("logPath", () => {
    test("keeps a URL without a query", () => {
        equal(logPath("/api/users/1"), "/api/users/1")
    })

    test("replaces a non-empty query with ?…", () => {
        equal(logPath("/?token=secret"), "/?…")
        equal(logPath("/a/b?x=1&y=2"), "/a/b?…")
        equal(logPath("/a??"), "/a?…")
    })

    test("drops an empty query", () => {
        equal(logPath("/a?"), "/a")
    })
})

suite("logReferer", () => {
    test("keeps the origin and path of a URL", () => {
        equal(
            logReferer("https://app.example/page/1?email=a%40b.example#top"),
            "https://app.example/page/1",
        )
        equal(logReferer("http://localhost:8888/"), "http://localhost:8888/")
    })

    test("drops credentials", () => {
        equal(
            logReferer("https://user:secret@app.example/p"),
            "https://app.example/p",
        )
    })

    test("reduces a value without an origin like a path", () => {
        equal(logReferer("-"), "-")
        equal(logReferer("not a url?token=x"), "not a url?…")
        equal(logReferer("about:blank#x"), "about:blank")
        equal(
            logReferer("android-app://com.example/p?q=1"),
            "android-app://com.example/p?…",
        )
    })
})
