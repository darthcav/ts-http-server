import { env } from "node:process"
import { getConsoleLogger, main } from "@darthcav/ts-utils"
import type { FastifyInstance } from "fastify"
import pkg from "../package.json" with { type: "json" }
import { createAppOptions } from "./app.ts"
import { readConfig } from "./config.ts"
import { createServer } from "./server.ts"

const logger = await getConsoleLogger(pkg.name, "info")

let fastify: FastifyInstance | undefined

// main() handles SIGINT/SIGTERM, uncaught exceptions, unhandled rejections and
// launcher failures, such as a configuration error thrown by readConfig() or a
// listen error passed to `done`: it runs `shutdown` once (closing the server),
// flushes the logs, then exits.
main(pkg.name, logger, {
    launcher: () =>
        new Promise<void>((resolve, reject) => {
            fastify = createServer({
                ...createAppOptions(readConfig(env), logger),
                done: (error) => (error ? reject(error) : resolve()),
            })
        }),
    shutdown: async () => {
        await fastify?.close()
        logger.info`Server closed`
    },
})
