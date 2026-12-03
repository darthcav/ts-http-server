import { isIP } from "node:net"
import type { FastifyReply, FastifyRequest } from "fastify"
import escapeLogText from "../utils/escapeLogText.ts"
import { logPath, logReferer } from "../utils/logUrl.ts"
import quotedString from "../utils/quotedString.ts"

/**
 * The response size for the log: the `Content-Length` value when it is
 * valid, a non-negative integer (RFC 9110, section 8.6), else `-`.
 */
function logSize(
    contentLength: number | string | string[] | undefined,
): string {
    if (typeof contentLength === "number") {
        return Number.isSafeInteger(contentLength) && contentLength >= 0
            ? String(contentLength)
            : "-"
    }
    return typeof contentLength === "string" && /^\d+$/.test(contentLength)
        ? contentLength
        : "-"
}

/** Quotes a logged value, escaping its quotes, then escapes it for the log. */
function quoted(value: string): string {
    return escapeLogText(quotedString(value))
}

/**
 * Fastify `onResponse` hook that logs completed request details:
 *
 * ```
 * {ip} -- {method} {url} HTTP/{httpVersion} {status} {size} {elapsed}ms "{referrer}" "{userAgent}"
 * ```
 *
 * {@link createServer} registers it via:
 * ```ts
 * fastify.addHook("onResponse", logResponse)
 * ```
 *
 * Uses `reply.log.info` for 2xx/3xx and `reply.log.error` for 4xx/5xx,
 * so each log record is automatically correlated with the request ID assigned by Fastify.
 *
 * Client-controlled fields (URL, `Referer`, `User-Agent`) are escaped with
 * `escapeLogText()`, so they are logged literally, on one line (CWE-117);
 * the quotes and backslashes of `Referer` and `User-Agent` are escaped too.
 * The client address is `-` unless `request.ip` is a valid IP address, and
 * the size is `-` unless `Content-Length` holds a valid length.
 *
 * Query strings can carry tokens or personal data, so the URL is logged as
 * its path, with a non-empty query shown as `?…`, and `Referer` as the
 * origin and path of its URL.
 *
 * @param request - The completed Fastify request.
 * @param reply - The Fastify reply containing status, headers, and elapsed time.
 */
export default async function logResponse(
    request: FastifyRequest,
    reply: FastifyReply,
): Promise<void> {
    const size = logSize(reply.getHeader("content-length"))

    const ip = isIP(request.ip) ? request.ip : "-"
    const url = escapeLogText(logPath(request.url))
    const referer = quoted(
        logReferer(String(request.headers["referer"] ?? "-")),
    )
    const userAgent = quoted(String(request.headers["user-agent"] ?? "-"))

    const line = `${ip} -- ${request.method} ${url} HTTP/${request.raw.httpVersion} ${reply.statusCode} ${size} ${Math.round(reply.elapsedTime)}ms ${referer} ${userAgent}`

    if (reply.statusCode < 400) {
        reply.log.info(line)
    } else {
        reply.log.error(line)
    }
}
