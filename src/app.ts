import type { Logger } from "@logtape/logtape"
import type { RouteOptions } from "fastify"
import pkg from "../package.json" with { type: "json" }
import type { AppConfig } from "./config.ts"
import defaultPlugins from "./defaults/defaultPlugins.ts"
import defaultRoutes from "./defaults/defaultRoutes.ts"
import type { ServerOptions } from "./server.ts"
import type { PluginEntry } from "./types.ts"
import omitUndefined from "./utils/omitUndefined.ts"

/**
 * Builds the `createServer()` options of the bundled application
 * (`npm start` and the Docker image) from its configuration: the package's
 * `locals`, {@link defaultPlugins} and {@link defaultRoutes} with the
 * configured `NODE_ENV`, and the `trustProxy` option. No route requires a
 * token: the bundled application has no authentication.
 *
 * Not re-exported from `src/index.ts`: it is the wiring of `src/start.ts`,
 * kept apart so it can be tested.
 *
 * @param config - The configuration read by `readConfig(env)`.
 * @param logger - The application logger.
 * @returns The server options, with the `plugins` and `routes` as the
 *   `Map`s of {@link defaultPlugins} and {@link defaultRoutes}. The caller
 *   listens on `config.host` and `config.port`.
 */
export function createAppOptions(
    config: AppConfig,
    logger: Logger,
): ServerOptions & {
    plugins: Map<string, PluginEntry>
    routes: Map<string, RouteOptions>
} {
    const { docs, trustProxy, nodeEnv } = config
    const locals = { pkg }

    return omitUndefined({
        logger,
        locals,
        plugins: defaultPlugins(omitUndefined({ locals, docs, nodeEnv })),
        routes: defaultRoutes({ nodeEnv }),
        fastifyOptions: trustProxy === undefined ? undefined : { trustProxy },
    })
}
