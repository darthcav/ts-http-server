import type { Logger } from "@logtape/logtape"
import type { RouteOptions } from "fastify"
import pkg from "../package.json" with { type: "json" }
import { createKeycloakVerifier } from "./auth/keycloak.ts"
import type { AppConfig } from "./config.ts"
import defaultPlugins from "./defaults/defaultPlugins.ts"
import defaultRoutes from "./defaults/defaultRoutes.ts"
import type { ServerOptions } from "./server.ts"
import type { PluginEntry, TokenVerifier } from "./types.ts"
import omitUndefined from "./utils/omitUndefined.ts"

/** The verifier without a Keycloak configuration: rejects every token. */
const denyAllTokens: TokenVerifier = async () => undefined

/**
 * Builds the `createServer()` options of the bundled application
 * (`npm start` and the Docker image) from its configuration: the package's
 * `locals`, the auth settings, {@link defaultPlugins} and
 * {@link defaultRoutes} with the configured `NODE_ENV`, the `trustProxy`
 * option, and a Keycloak `verifyToken` when Keycloak is configured (one
 * rejecting every token otherwise, as the configuration warns). Logs the
 * configuration warnings at `warn` level.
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
    for (const warning of config.warnings) {
        logger.warn`Configuration warning: ${warning}`
    }

    const { authPaths, authRealm, keycloakAuth, docs, trustProxy, nodeEnv } =
        config
    const locals = { pkg }
    const auth =
        authPaths &&
        omitUndefined({
            paths: authPaths,
            realm: authRealm,
            verifyToken: keycloakAuth
                ? createKeycloakVerifier(keycloakAuth, {
                      logger: logger.getChild("keycloak"),
                  })
                : denyAllTokens,
        })

    return omitUndefined({
        logger,
        locals,
        auth,
        plugins: defaultPlugins(
            omitUndefined({ locals, auth, keycloakAuth, docs, nodeEnv }),
        ),
        routes: defaultRoutes({ nodeEnv }),
        fastifyOptions: trustProxy === undefined ? undefined : { trustProxy },
    })
}
