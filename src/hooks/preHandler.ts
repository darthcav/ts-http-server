import type { FastifyReply, FastifyRequest } from "fastify"
import escapeLogText from "../escapeLogText.ts"
import { logPath } from "./logUrl.ts"

/**
 * Browser-initiated probe paths answered with an empty `204 No Content` instead
 * of falling through to the `notFound` handler (which would log a 404 error).
 *
 * Currently covers the Chromium DevTools automatic workspace discovery endpoint.
 */
const NO_CONTENT_PATHS = new Set([
    "/.well-known/appspecific/com.chrome.devtools.json",
])

/**
 * Fastify `preHandler` hook that logs incoming request details:
 *
 * ```
 * Incoming request [{id}]: {method} {url} HTTP/{httpVersion} from {ip}
 * ```
 *
 * Intended to be registered via:
 * ```ts
 * fastify.addHook("preHandler", preHandler)
 * ```
 *
 * The URL is logged as its path, with a non-empty query shown as `?…`; the
 * URL and the address are escaped with `escapeLogText()`.
 *
 * Uses `request.log.debug` so each log record is automatically correlated with
 * the request ID assigned by Fastify.
 *
 * Browser probes for known paths (e.g. the Chromium DevTools discovery
 * request), with or without a query string, get an empty `204 No Content` instead of being logged as 404
 * errors.
 *
 * @param request - The incoming Fastify request to log.
 * @param reply - The Fastify reply, used to short-circuit known probe paths.
 */
export default async function preHandler(
    request: FastifyRequest,
    reply: FastifyReply,
): Promise<void> {
    request.log.debug(
        `Incoming request [${request.id}]: ${request.method} ${escapeLogText(logPath(request.url))} HTTP/${request.raw.httpVersion} from ${escapeLogText(request.ip)}`,
    )

    // Match the path only: a query string (`?v=1`) does not make it another probe.
    if (NO_CONTENT_PATHS.has(request.url.replace(/\?.*/s, ""))) {
        await reply.code(204).send()
    }
}
