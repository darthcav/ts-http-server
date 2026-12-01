import { env } from "node:process"
import { getConsoleLogger, main } from "@darthcav/ts-utils"
import type { FastifyInstance } from "fastify"
import pkg from "../package.json" with { type: "json" }
import { createKeycloakVerifier } from "./auth/keycloak.ts"
import { readConfig } from "./config.ts"
import { defaultPlugins, defaultRoutes, launcher } from "./index.ts"

const logger = await getConsoleLogger(pkg.name, "info")

let fastify: FastifyInstance | undefined

// main() handles SIGINT/SIGTERM, uncaught exceptions, unhandled rejections and
// launcher failures, such as a listen error passed to `done`: it runs
// `shutdown` once (closing the server), flushes the logs, then exits.
main(pkg.name, logger, {
    launcher: () =>
        new Promise<void>((resolve, reject) => {
            const config = readConfig(env)

            for (const warning of config.warnings) {
                logger.warn`Configuration warning: ${warning}`
            }

            const locals = {
                pkg,
                host: config.host,
                port: config.port,
                ...(config.authPaths ? { authPaths: config.authPaths } : {}),
                ...(config.authRealm ? { authRealm: config.authRealm } : {}),
            }
            const plugins = defaultPlugins({
                locals,
                ...(config.keycloakAuth
                    ? { keycloakAuth: config.keycloakAuth }
                    : {}),
                ...(config.docs !== undefined ? { docs: config.docs } : {}),
            })
            const routes = defaultRoutes({ nodeEnv: config.nodeEnv })

            fastify = launcher({
                logger,
                locals,
                plugins,
                routes,
                ...(config.trustProxy !== undefined
                    ? { opts: { trustProxy: config.trustProxy } }
                    : {}),
                ...(config.keycloakAuth
                    ? {
                          verifyToken: createKeycloakVerifier(
                              config.keycloakAuth,
                              {
                                  logger: logger.getChild("keycloak"),
                              },
                          ),
                      }
                    : {}),
                done: (error) => (error ? reject(error) : resolve()),
            })
        }),
    shutdown: async () => {
        await fastify?.close()
        logger.info`Server closed`
    },
})
