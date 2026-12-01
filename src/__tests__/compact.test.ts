import { deepEqual } from "node:assert/strict"
import { suite, test } from "node:test"
import type { Assert, Equal } from "@darthcav/ts-utils/type-testing"
import { type Compact, compact } from "../compact.ts"

suite("compact", () => {
    test("drops the undefined properties and keeps the other falsy ones", () => {
        deepEqual(
            compact({ a: undefined, b: "", c: 0, d: false, e: null, f: "x" }),
            { b: "", c: 0, d: false, e: null, f: "x" },
        )
    })

    test("makes the keys that may be undefined optional, without undefined", () => {
        type Result = Compact<{ a: string; b: number | undefined; c?: boolean }>
        type _Required = Assert<Equal<Result["a"], string>>
        type _Optional = Assert<
            Equal<Pick<Result, "b" | "c">, { b?: number; c?: boolean }>
        >
        // Assignable where the property is optional under
        // exactOptionalPropertyTypes.
        const input: { b: number | undefined } = { b: undefined }
        const value: { b?: number } = compact(input)
        deepEqual(value, {})
    })
})
