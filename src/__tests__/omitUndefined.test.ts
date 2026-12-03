import { deepEqual, equal } from "node:assert/strict"
import { suite, test } from "node:test"
import type { Assert, Equal } from "@darthcav/ts-utils/type-testing"
import omitUndefined, { type OmitUndefined } from "../utils/omitUndefined.ts"

suite("omitUndefined", () => {
    test("drops the undefined properties and keeps every other value", () => {
        const result = omitUndefined({
            a: undefined,
            b: 0,
            c: false,
            d: null,
            e: "",
        })
        deepEqual(result, { b: 0, c: false, d: null, e: "" })
        equal("a" in result, false)
    })

    test("returns a copy", () => {
        const value = { a: 1 }
        const result = omitUndefined(value)
        deepEqual(result, value)
        equal(result === value, false)
    })

    test("makes the properties that may be undefined optional", () => {
        type _Optional = Assert<
            Equal<
                OmitUndefined<{ a: string | undefined; b: number }>,
                { a?: string } & { b: number }
            >
        >
        const a: string | undefined = undefined
        const result: { a?: string; b: number } = omitUndefined({ a, b: 1 })
        deepEqual(result, { b: 1 })
    })
})
