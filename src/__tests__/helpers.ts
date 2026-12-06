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
import type { Payload } from "@hapi/boom"
import {
    configure,
    type Logger,
    type LogLevel,
    type LogRecord,
} from "@logtape/logtape"
import type { FastifyInstance } from "fastify"
import type { HealthReport } from "../defaults/defaultRoutes.ts"
import { HEALTH_STATUSES } from "../defaults/routeSchemas.ts"
import type { ServerOptions } from "../server.ts"
import { createServer } from "../server.ts"
import type { PackageMetadata, ServerLocals } from "../types.ts"

/**
 * Creates a server with {@link createServer} and listens on a port the
 * system picks (`0`) of `localhost`, so suites need no port registry and
 * can run in parallel.
 *
 * @param options - The server options; `logger` defaults to a dummy logger
 *   and `locals` to `{}`.
 * @returns The listening Fastify instance, its port, and its base URL
 *   (`http://localhost:<port>`, without a trailing slash).
 */
export async function startServer(
    options: Omit<ServerOptions, "logger" | "locals"> & {
        logger?: Logger
        locals?: ServerLocals
    },
): Promise<{ server: FastifyInstance; port: number; base: string }> {
    const { logger = getDummyLogger(), locals = {}, ...rest } = options
    const server = createServer({ ...rest, logger, locals })
    await server.listen({ host: "localhost", port: 0 })
    const port = portOf(server.server)
    return { server, port, base: `http://localhost:${port}` }
}

/**
 * Returns the `locals` most suites pass to `createServer()` and
 * `defaultPlugins()`: the package metadata of a test package. A new object
 * on each call, so a suite that changes its copy leaves the others as they
 * are.
 *
 * @returns `{ pkg }` with the `name`, `version` and `description` of the
 *   test package.
 */
export function testLocals(): { pkg: PackageMetadata } {
    return {
        pkg: { name: "ts-http-server", version: "0.0.0", description: "Test" },
    }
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
 * `@darthcav/ts-utils` has only the two-argument `isArrayOf`; `shape()` and
 * `recordOf()` take this one-argument form.
 *
 * @param guard - The guard of each item.
 * @returns A type guard for `T[]`.
 */
function arrayOf<T>(guard: TypeGuard<T>): TypeGuard<T[]> {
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
export type ErrorBody = Pick<Payload, "statusCode" | "error" | "message">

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

/**
 * Builds a type guard for one of the given values.
 *
 * @param values - The accepted values.
 * @returns A type guard for the union of `values`.
 */
function oneOf<const T extends readonly unknown[]>(
    ...values: T
): TypeGuard<T[number]> {
    const accepted: ReadonlySet<unknown> = new Set(values)
    return (value: unknown): value is T[number] => accepted.has(value)
}

/** Checks a {@link HealthReport}, the JSON body of `GET /health`. */
export const isHealthReport: TypeGuard<HealthReport> = shape<HealthReport>({
    status: oneOf(...HEALTH_STATUSES),
    version: optional(isString),
    releaseId: optional(isString),
    serviceId: optional(isString),
    description: optional(isString),
    timestamp: isString,
    uptime: isFiniteNumber,
    checks: optional(
        recordOf(
            arrayOf(
                shape<NonNullable<HealthReport["checks"]>[string][number]>({
                    status: oneOf(...HEALTH_STATUSES),
                    componentId: optional(isString),
                    componentType: optional(isString),
                    observedValue: isAnything,
                    observedUnit: optional(isString),
                    output: optional(isString),
                    time: isString,
                }),
            ),
        ),
    ),
    environment: shape<HealthReport["environment"]>({
        nodeVersion: isString,
        platform: isString,
        arch: isString,
        pid: isFiniteNumber,
        nodeEnv: isString,
    }),
    memory: optional(
        shape<NonNullable<HealthReport["memory"]>>({
            rss: isFiniteNumber,
            heapTotal: isFiniteNumber,
            heapUsed: isFiniteNumber,
            external: isFiniteNumber,
        }),
    ),
})

/**
 * Configures LogTape to push every record at `lowestLevel` or above to
 * `records`, leaving out LogTape's own meta records. Call `reset()` of
 * `@logtape/logtape` once the suite is done.
 *
 * @param records - The array the records are pushed to.
 * @param lowestLevel - The lowest level kept.
 */
export async function captureLogs(
    records: LogRecord[],
    lowestLevel: LogLevel,
): Promise<void> {
    await configure({
        sinks: {
            memory: (record: LogRecord) => {
                records.push(record)
            },
        },
        loggers: [
            { category: [], sinks: ["memory"], lowestLevel },
            {
                category: ["logtape", "meta"],
                sinks: [],
                parentSinks: "override",
            },
        ],
        reset: true,
    })
}

/**
 * The text of a LogTape record's message, with its values in place.
 *
 * @param record - The record.
 * @returns The message as one string.
 */
export function messageOf(record: LogRecord): string {
    return record.message.map(String).join("")
}

/**
 * Whether `a` and `b` share an object or array at any depth, so that
 * changing one in place would change the other.
 */
export function sharesObject(a: unknown, b: unknown): boolean {
    const objects = (value: unknown, found: Set<unknown>): Set<unknown> => {
        if (typeof value === "object" && value !== null && !found.has(value)) {
            found.add(value)
            for (const entry of Object.values(value)) {
                objects(entry, found)
            }
        }
        return found
    }
    const inA = objects(a, new Set())
    return [...objects(b, new Set())].some((value) => inA.has(value))
}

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
