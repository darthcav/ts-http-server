import type { FastifyRequest } from "fastify"
import escapeLogText from "../utils/escapeLogText.ts"
import { logPath } from "../utils/logUrl.ts"

/**
 * Fastify `onRequest` hook that logs each incoming request at `debug`:
 *
 * ```
 * Incoming request [{id}]: {method} {url} HTTP/{httpVersion} from {ip}
 * ```
 *
 * {@link createServer} registers it before the auth hook, so requests that
 * are rejected with a 401, or match no route, are logged too:
 * ```ts
 * fastify.addHook("onRequest", logRequest)
 * ```
 *
 * The URL is logged as its path, with a non-empty query shown as `?…`; the
 * request ID, the URL and the address are escaped with `escapeLogText()`:
 * the ID is a UUID by default, but a caller's `fastifyOptions` can take it
 * from a request header (`requestIdHeader`) or a custom `genReqId`.
 *
 * Uses `request.log.debug` so each log record is automatically correlated with
 * the request ID assigned by Fastify.
 *
 * @param request - The incoming Fastify request to log.
 */
export default async function logRequest(
    request: FastifyRequest,
): Promise<void> {
    request.log.debug(
        `Incoming request [${escapeLogText(request.id)}]: ${request.method} ${escapeLogText(logPath(request.url))} HTTP/${request.raw.httpVersion} from ${escapeLogText(request.ip)}`,
    )
}
