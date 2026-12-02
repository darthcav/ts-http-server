import { randomUUID } from "node:crypto"
import { getLogTapeFastifyLogger } from "@logtape/fastify"
import type { Logger } from "@logtape/logtape"
import { type FastifyServerOptions, LogController } from "fastify"

/**
 * Returns base `FastifyServerOptions` used as defaults in {@link createServer}.
 *
 * Uses LogTape's `getLogTapeFastifyLogger` (at its default `info` level) as
 * `loggerInstance`, so that all Fastify internal logs are routed through
 * LogTape under `logger.category`.
 * Fastify's own request logging is disabled through a `LogController`, in
 * favor of the access log lines of the {@link logRequest} and
 * {@link logResponse} hooks.
 *
 * Sets `requestTimeout` to 120 seconds: Fastify's default of `0` turns off
 * Node's own limit, so a client that never finishes its request body would
 * hold the connection forever; it now gets a `408 Request Timeout`.
 *
 * Generates request IDs via `crypto.randomUUID()`. Proxy trust is **disabled**
 * (`trustProxy: false`) so `X-Forwarded-For` cannot be spoofed; enable it
 * (`true` or, preferably, an IP/CIDR allowlist) only behind a trusted proxy.
 * Fastify ignores hop counts, since they cannot validate the immediate peer.
 * Callers may override any field by spreading their own options on top.
 *
 * @param logger - The application LogTape logger; its category is used as the
 *   base category for Fastify's own logger.
 * @returns Base `FastifyServerOptions` to spread into the `Fastify(...)` call.
 */
export default function defaultFastifyOptions(
    logger: Logger,
): FastifyServerOptions {
    return {
        genReqId: () => randomUUID(),
        requestTimeout: 120_000,
        trustProxy: false,
        logController: new LogController({ disableRequestLogging: true }),
        loggerInstance: getLogTapeFastifyLogger({ category: logger.category }),
    }
}
