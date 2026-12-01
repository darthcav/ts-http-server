import type { Logger } from "@logtape/logtape"
import pkg from "../package.json" with { type: "json" }
import { createKeycloakVerifier } from "./auth/keycloak.ts"
import { compact } from "./compact.ts"
import type { AppConfig } from "./config.ts"
import defaultPlugins from "./defaults/defaultPlugins.ts"
import defaultRoutes from "./defaults/defaultRoutes.ts"
import type { LauncherOptions } from "./types.ts"

/**
 * Builds the `launcher()` options of the bundled application (`npm start`
 * and the Docker image) from its configuration: the package's `locals` with
 * the host, port and auth settings, {@link defaultPlugins},
 * {@link defaultRoutes} with the configured `NODE_ENV`, the `trustProxy`
 * option, and a Keycloak `verifyToken` when Keycloak is configured. Logs the
 * configuration warnings at `warn` level.
 *
 * Not re-exported from `src/index.ts`: it is the wiring of `src/start.ts`,
 * kept apart so it can be tested.
 *
 * @param config - The configuration read by `readConfig(env)`.
 * @param logger - The application logger.
 * @returns The launcher options, without `done`.
 */
export function createAppOptions(
    config: AppConfig,
    logger: Logger,
): Omit<LauncherOptions, "done"> {
    for (const warning of config.warnings) {
        logger.warn`Configuration warning: ${warning}`
    }

    const { authPaths, authRealm, keycloakAuth, docs, trustProxy } = config
    const locals = compact({
        pkg,
        host: config.host,
        port: config.port,
        authPaths,
        authRealm,
    })

    return compact({
        logger,
        locals,
        plugins: defaultPlugins(compact({ locals, keycloakAuth, docs })),
        routes: defaultRoutes({ nodeEnv: config.nodeEnv }),
        opts: trustProxy === undefined ? undefined : { trustProxy },
        verifyToken:
            keycloakAuth &&
            createKeycloakVerifier(keycloakAuth, {
                logger: logger.getChild("keycloak"),
            }),
    })
}
