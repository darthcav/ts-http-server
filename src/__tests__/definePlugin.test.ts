import { deepEqual, equal } from "node:assert/strict"
import { suite, test } from "node:test"
import FastifyAccepts from "@fastify/accepts"
import FastifyCors from "@fastify/cors"
import FastifyEtag from "@fastify/etag"
import { definePlugin } from "../utils/definePlugin.ts"

suite("definePlugin", () => {
    test("returns the plugin with its options", () => {
        const opts = { origin: false }
        deepEqual(definePlugin(FastifyCors, opts), {
            plugin: FastifyCors,
            opts,
        })
    })

    test("leaves opts out when there are none", () => {
        const entry = definePlugin(FastifyAccepts)
        equal(entry.plugin, FastifyAccepts)
        equal("opts" in entry, false)
    })

    test("rejects options the plugin does not take (type level)", () => {
        // @ts-expect-error `notAnOption` is not a @fastify/cors option
        definePlugin(FastifyCors, { notAnOption: 1 })
        // @ts-expect-error `algorithm` takes a string
        const entry = definePlugin(FastifyEtag, { algorithm: 1 })
        equal(entry.plugin, FastifyEtag)
    })
})
