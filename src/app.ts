import type { Logger } from "@logtape/logtape"
import pkg from "../package.json" with { type: "json" }
import { createKeycloakVerifier } from "./auth/keycloak.ts"
import { compact } from "./compact.ts"
import type { AppConfig } from "./config.ts"
import defaultPlugins from "./defaults/defaultPlugins.ts"
import defaultRoutes from "./defaults/defaultRoutes.ts"
import type { ServerOptions, TokenVerifier } from "./types.ts"

/** The verifier without a Keycloak configuration: rejects every token. */
const denyAllTokens: TokenVerifier = async () => undefined

/**
 * Builds the `createServer()` options of the bundled application
 * (`npm start` and the Docker image) from its configuration: the package's
 * `locals`, the auth settings, {@link defaultPlugins},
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
 * @returns The server options. The caller listens on `config.host` and
 *   `config.port`.
 */
export function createAppOptions(
    config: AppConfig,
    logger: Logger,
): ServerOptions {
    for (const warning of config.warnings) {
        logger.warn`Configuration warning: ${warning}`
    }

    const { authPaths, authRealm, keycloakAuth, docs, trustProxy } = config
    const locals = { pkg }
    const auth =
        authPaths &&
        compact({
            paths: authPaths,
            realm: authRealm,
            verifyToken: keycloakAuth
                ? createKeycloakVerifier(keycloakAuth, {
                      logger: logger.getChild("keycloak"),
                  })
                : denyAllTokens,
        })

    return compact({
        logger,
        locals,
        auth,
        plugins: defaultPlugins(compact({ locals, auth, keycloakAuth, docs })),
        routes: defaultRoutes({ nodeEnv: config.nodeEnv }),
        opts: trustProxy === undefined ? undefined : { trustProxy },
    })
}
