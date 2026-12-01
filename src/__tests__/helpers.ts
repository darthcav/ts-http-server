import { env } from "node:process"
import { getDummyLogger } from "@darthcav/ts-utils"
import type { Logger } from "@logtape/logtape"
import type { FastifyInstance } from "fastify"
import launcher from "../launcher.ts"
import type { LauncherLocals, LauncherOptions } from "../types.ts"

/**
 * Starts a server with {@link launcher} and resolves once it is listening,
 * through the launcher's `done` callback, instead of sleeping for a guessed
 * delay. A failing `listen` exits the process (see {@link launcher}), so the
 * promise never stays pending for that reason.
 *
 * @param options - The launcher options, without `done`.
 * @returns The listening Fastify instance.
 */
export function listen(
    options: Omit<LauncherOptions, "done">,
): Promise<FastifyInstance> {
    return new Promise((resolve) => {
        const fastify = launcher({ ...options, done: () => resolve(fastify) })
    })
}

/**
 * Starts a server with {@link launcher} on a port the system picks (`0`),
 * so suites need no port registry and can run in parallel.
 *
 * @param options - The launcher options, without `done`; `locals.port` is
 *   ignored, and `logger` defaults to a dummy logger.
 * @returns The listening Fastify instance, its port, and its base URL
 *   (`http://localhost:<port>`, without a trailing slash).
 */
export async function startServer(
    options: Omit<LauncherOptions, "done" | "logger" | "locals"> & {
        logger?: Logger
        locals?: LauncherLocals
    },
): Promise<{ server: FastifyInstance; port: number; base: string }> {
    const { logger = getDummyLogger(), locals, ...rest } = options
    const server = await listen({
        ...rest,
        logger,
        locals: { ...locals, port: 0 },
    })
    const address = server.server.address()
    if (address === null || typeof address === "string") {
        throw new Error(`Unexpected server address: ${address}`)
    }
    const { port } = address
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
