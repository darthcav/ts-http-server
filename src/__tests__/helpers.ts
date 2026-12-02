import { request } from "node:http"
import { env } from "node:process"
import { getDummyLogger } from "@darthcav/ts-utils"
import {
    isArrayOf,
    isFiniteNumber,
    isRuntimeObject,
    isString,
    type TypeGuard,
} from "@darthcav/ts-utils/core"
import type { Logger } from "@logtape/logtape"
import type { FastifyInstance } from "fastify"
import { createServer } from "../server.ts"
import type { ServerLocals, ServerOptions } from "../types.ts"

/**
 * Starts a server with {@link createServer} and resolves once it is listening,
 * through the `done` callback of {@link createServer}, instead of sleeping for a guessed
 * delay. It rejects with the error when `listen` fails.
 *
 * @param options - The server options, without `done`.
 * @returns The listening Fastify instance.
 */
export function listen(
    options: Omit<ServerOptions, "done">,
): Promise<FastifyInstance> {
    return new Promise((resolve, reject) => {
        const fastify = createServer({
            ...options,
            done: (error) => (error ? reject(error) : resolve(fastify)),
        })
    })
}

/**
 * Starts a server with {@link createServer} on a port the system picks (`0`),
 * so suites need no port registry and can run in parallel.
 *
 * @param options - The server options, without `done`; `locals.port` is
 *   ignored, and `logger` defaults to a dummy logger.
 * @returns The listening Fastify instance, its port, and its base URL
 *   (`http://localhost:<port>`, without a trailing slash).
 */
export async function startServer(
    options: Omit<ServerOptions, "done" | "logger" | "locals"> & {
        logger?: Logger
        locals?: ServerLocals
    },
): Promise<{ server: FastifyInstance; port: number; base: string }> {
    const { logger = getDummyLogger(), locals, ...rest } = options
    const server = await listen({
        ...rest,
        logger,
        locals: { ...locals, port: 0 },
    })
    const port = portOf(server.server)
    return { server, port, base: `http://localhost:${port}` }
}

/**
 * Runs `fn` with `NODE_ENV` set to `value` (or unset when `undefined`), then
 * restores the previous value, so the tests don't depend on the environment
 * they run in.
 *
 * @param value - The `NODE_ENV` value to set, or `undefined` to unset it.
 * @param fn - The (possibly asynchronous) function to run.
 * @returns What `fn` returns, once it has settled.
 */
export async function withNodeEnv<T>(
    value: string | undefined,
    fn: () => T | Promise<T>,
): Promise<T> {
    const previous = env["NODE_ENV"]
    const set = (next: string | undefined): void => {
        if (next === undefined) {
            delete env["NODE_ENV"]
        } else {
            env["NODE_ENV"] = next
        }
    }
    set(value)
    try {
        return await fn()
    } finally {
        set(previous)
    }
}

/** A type guard for each property of `T`. */
type Shape<T> = { [K in keyof T]-?: TypeGuard<T[K]> }

/**
 * Builds a type guard for a plain object whose properties pass the given
 * guards. Properties not listed are allowed.
 *
 * @param fields - The guard of each property.
 * @returns A type guard for `T`.
 */
export function shape<T>(fields: Shape<T>): TypeGuard<T> {
    const guards: [string, TypeGuard<unknown>][] = Object.entries(fields)
    return (value: unknown): value is T =>
        isRuntimeObject(value) &&
        guards.every(([key, guard]) => guard(value[key]))
}

/**
 * Lets a guard also accept `undefined`, for optional properties.
 *
 * @param guard - The guard of the value when present.
 * @returns A type guard for `T | undefined`.
 */
export function optional<T>(guard: TypeGuard<T>): TypeGuard<T | undefined> {
    return (value: unknown): value is T | undefined =>
        value === undefined || guard(value)
}

/**
 * Builds a type guard for an array whose items pass `guard`.
 *
 * @param guard - The guard of each item.
 * @returns A type guard for `T[]`.
 */
export function arrayOf<T>(guard: TypeGuard<T>): TypeGuard<T[]> {
    return (value: unknown): value is T[] => isArrayOf(value, guard)
}

/**
 * Builds a type guard for a plain object whose values pass `guard`.
 *
 * @param guard - The guard of each value.
 * @returns A type guard for `Record<string, T>`.
 */
export function recordOf<T>(guard: TypeGuard<T>): TypeGuard<Record<string, T>> {
    return (value: unknown): value is Record<string, T> =>
        isRuntimeObject(value) && Object.values(value).every(guard)
}

/** Accepts any value, for properties whose type a test does not check. */
export function isAnything(_value: unknown): _value is unknown {
    return true
}

/**
 * Reads a JSON body and checks it with `guard`, so tests assert its shape at
 * run time instead of casting it.
 *
 * @param res - A `fetch` response or an `inject` response.
 * @param guard - The type guard the body must pass.
 * @returns The body, typed as `T`.
 * @throws {Error} When the body does not pass `guard`.
 */
export async function readJson<T>(
    res: { json(): unknown },
    guard: TypeGuard<T>,
): Promise<T> {
    const body: unknown = await res.json()
    if (!guard(body)) {
        throw new Error(`Unexpected JSON body: ${JSON.stringify(body)}`)
    }
    return body
}

/** The JSON body of an error response (Boom's payload, or the generic one). */
export type ErrorBody = { statusCode: number; error: string; message: string }

/** Checks an {@link ErrorBody}. */
export const isErrorBody: TypeGuard<ErrorBody> = shape<ErrorBody>({
    statusCode: isFiniteNumber,
    error: isString,
    message: isString,
})

/** The JSON body of `GET /api/`. */
export type MessageBody = { message: string }

/** Checks a {@link MessageBody}. */
export const isMessageBody: TypeGuard<MessageBody> = shape<MessageBody>({
    message: isString,
})

/** One result of the `checks` object of the `/health` report. */
export type CheckResultBody = {
    status: string
    time: string
    output?: string | undefined
    observedValue?: unknown
    observedUnit?: string | undefined
    componentType?: string | undefined
}

/** The JSON body of `GET /health`. */
export type HealthBody = {
    status: string
    version?: string | undefined
    serviceId?: string | undefined
    timestamp: string
    uptime: number
    checks?: Record<string, CheckResultBody[]> | undefined
    environment: {
        nodeVersion: string
        platform: string
        arch: string
        pid: number
        nodeEnv: string
    }
    memory?: { rss: number; heapTotal: number; heapUsed: number } | undefined
}

/** Checks a {@link HealthBody}. */
export const isHealthBody: TypeGuard<HealthBody> = shape<HealthBody>({
    status: isString,
    version: optional(isString),
    serviceId: optional(isString),
    timestamp: isString,
    uptime: isFiniteNumber,
    checks: optional(
        recordOf(
            arrayOf(
                shape<CheckResultBody>({
                    status: isString,
                    time: isString,
                    output: optional(isString),
                    observedValue: isAnything,
                    observedUnit: optional(isString),
                    componentType: optional(isString),
                }),
            ),
        ),
    ),
    environment: shape<HealthBody["environment"]>({
        nodeVersion: isString,
        platform: isString,
        arch: isString,
        pid: isFiniteNumber,
        nodeEnv: isString,
    }),
    memory: optional(
        shape<{ rss: number; heapTotal: number; heapUsed: number }>({
            rss: isFiniteNumber,
            heapTotal: isFiniteNumber,
            heapUsed: isFiniteNumber,
        }),
    ),
})

/**
 * Returns the port a listening `node:http` or `node:net` server is bound to.
 *
 * @param server - A listening server.
 * @returns Its TCP port.
 * @throws {Error} When the server is not listening on a TCP port.
 */
export function portOf(server: {
    address(): ReturnType<import("node:net").Server["address"]>
}): number {
    const address = server.address()
    if (address === null || typeof address === "string") {
        throw new Error(`Unexpected server address: ${address}`)
    }
    return address.port
}

/**
 * Sends `GET <path>` to `localhost:<port>` with the path exactly as given.
 * `fetch` resolves `..` and `%2e%2e` segments before it sends a request,
 * so path traversal tests need this instead.
 *
 * @param port - The port the server listens on.
 * @param path - The request target, sent unchanged.
 * @returns The status code and the body as text.
 */
export function getRaw(
    port: number,
    path: string,
): Promise<{ status: number; body: string }> {
    return new Promise((resolve, reject) => {
        request({ host: "localhost", port, path }, (res) => {
            let body = ""
            res.setEncoding("utf8")
            res.on("data", (chunk: string) => {
                body += chunk
            })
            res.on("end", () =>
                resolve({ status: Number(res.statusCode), body }),
            )
            res.on("error", reject)
        })
            .on("error", reject)
            .end()
    })
}
