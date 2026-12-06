// A consumer of the package: it declares its locals by declaration merging,
// as the README shows, and compiles against the built declarations in dist/
// (`npm run check:exports`). It stays out of src/, so the required key it
// declares does not reach the project's own type tests.
import type { ServerLocals, ServerOptions } from "@darthcav/ts-http-server"
import type { Assert, Equal } from "@darthcav/ts-utils/type-testing"
import type { FastifyInstance } from "fastify"

declare module "@darthcav/ts-http-server" {
    interface ServerLocals {
        region: string
    }
}

export const locals: ServerLocals = { region: "eu-west" }

// @ts-expect-error `region` is required once declared
export const missing: ServerLocals = {}

// @ts-expect-error `region` is a string
export const wrongType: ServerLocals = { region: 1 }

// @ts-expect-error createServer() takes the declared locals only
export const options: Pick<ServerOptions, "locals"> = { locals: {} }

// The handlers read the declared key from the Fastify instance.
export type _Instance = Assert<
    Equal<FastifyInstance["locals"]["region"], string>
>
