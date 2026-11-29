import type { FastifyInstance } from "fastify"
import launcher from "../launcher.ts"
import type { LauncherOptions } from "../types.ts"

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
