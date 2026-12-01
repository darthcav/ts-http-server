import { equal, rejects } from "node:assert/strict"
import { suite, test } from "node:test"
import type { Boom } from "@hapi/boom"
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { createMethodNotAllowedHandler } from "../handlers/methodNotAllowedHandler.ts"

suite("createMethodNotAllowedHandler", () => {
    // Fastify route handlers carry a `this: FastifyInstance` context; the
    // handler uses neither it nor its arguments, so bare stubs suffice.
    const server = {} as FastifyInstance
    const request = {} as FastifyRequest
    const reply = {} as FastifyReply

    /** Calls the handler and returns the Boom error it throws. */
    async function thrown(allowedMethods: string[]): Promise<Boom> {
        const handler = createMethodNotAllowedHandler(allowedMethods)
        let error: Boom | undefined
        await rejects(
            async () => handler.call(server, request, reply),
            (e: Boom) => {
                error = e
                return true
            },
        )
        return error as Boom
    }

    test("throws a Boom 405 error", async () => {
        const error = await thrown(["GET", "HEAD"])
        equal(error.isBoom, true)
        equal(error.output.statusCode, 405)
    })

    test("joins the allowed methods into the Allow header of the error", async () => {
        const error = await thrown(["GET", "HEAD", "POST"])
        equal(error.output.headers["Allow"], "GET, HEAD, POST")
    })

    test("emits a single method without a separator", async () => {
        const error = await thrown(["GET"])
        equal(error.output.headers["Allow"], "GET")
    })

    test("keeps the methods it was created with", async () => {
        const methods = ["GET"]
        const handler = createMethodNotAllowedHandler(methods)
        methods.push("POST")
        await rejects(
            async () => handler.call(server, request, reply),
            (e: Boom) => e.output.headers["Allow"] === "GET",
        )
    })
})
