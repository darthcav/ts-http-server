import { STATUS_CODES } from "node:http"
import { isBoom } from "@hapi/boom"
import type { FastifyError, FastifyReply, FastifyRequest } from "fastify"
import escapeLogText from "../escapeLogText.ts"

/** Returns `code` when it is an HTTP error status (4xx or 5xx). */
function errorStatus(code: number | undefined): number | undefined {
    return code !== undefined && code >= 400 && code <= 599 ? code : undefined
}

async function sendError(
    reply: FastifyReply,
    request: FastifyRequest,
    accept: ReturnType<FastifyRequest["accepts"]>,
    status: number,
    message: string,
    jsonBody: unknown,
    plainText: string,
): Promise<void> {
    switch (accept.type(["html", "json"])) {
        case "html":
            try {
                const html = await reply.viewAsync("_error", {
                    menu_name: "",
                    header: `HTTP error ${status} (${message})`,
                    uri: request.url,
                    status,
                    message,
                })
                return reply.type("text/html; charset=utf-8").send(html)
            } catch (renderError) {
                // The render error names files and template lines: log it,
                // and answer with the plain-text body instead.
                request.log.error(
                    `Error page rendering failed: ${escapeLogText(String(renderError))}`,
                )
                return reply.type("text/plain").send(plainText)
            }
        case "json":
            return reply.type("application/json").send(jsonBody)
        default:
            return reply.type("text/plain").send(plainText)
    }
}

/**
 * Fastify error handler supporting Boom errors and generic errors.
 *
 * Negotiates the response format via `@fastify/accepts`:
 * - `text/html` — renders `_error.ejs` (requires `@fastify/view`). When
 *   it fails to render, the render error is logged and the response falls
 *   back to plain text, so file paths and template source never reach the
 *   client.
 * - `application/json` — JSON payload.
 * - Otherwise — plain-text.
 *
 * Boom errors answer with the status, headers, and payload of `error.output`
 * (e.g. `WWW-Authenticate`, `Allow`, or `Retry-After`). Boom
 * itself replaces the message of `500` errors with a generic one; Boom server
 * (5xx) errors are logged via `request.log.error` with their real message and
 * stack. Use Boom errors for intentional, client-facing messages.
 *
 * Other errors answer with their own 4xx/5xx `statusCode` (as Fastify's own
 * errors carry, e.g. 400 for an invalid JSON body), else a 4xx/5xx status
 * already set on the reply, else 500. The client receives only the HTTP status
 * reason phrase (e.g. `"Bad Request"`), never the error's message or stack;
 * the real error is logged (5xx via `request.log.error` with its stack, 4xx
 * via `request.log.info`), escaped with `escapeLogText()` since it can
 * carry client input.
 *
 * @param error - The Fastify or Boom error that triggered the handler.
 * @param request - The Fastify request associated with the error.
 * @param reply - The Fastify reply used to send the error response.
 */
export default async function defaultErrorHandler(
    error: FastifyError,
    request: FastifyRequest,
    reply: FastifyReply,
): Promise<void> {
    const accept = request.accepts()

    if (isBoom(error)) {
        // Send Boom's payload as is: copying `error.message` into it would
        // undo Boom's generic message for 500 errors.
        const { statusCode, headers, payload } = error.output
        if (error.isServer) {
            request.log.error(
                `Server error: ${escapeLogText(error.stack ?? error.message)}`,
            )
        }
        reply.status(statusCode).headers(headers)
        return sendError(
            reply,
            request,
            accept,
            statusCode,
            payload.message,
            payload,
            `${payload.error} :: ${payload.message}`,
        )
    }

    // The same status precedence as Fastify's own error handler.
    const status =
        errorStatus(error.statusCode) ?? errorStatus(reply.statusCode) ?? 500
    reply.status(status)

    if (status >= 500) {
        request.log.error(
            `Unhandled error: ${escapeLogText(error.stack ?? error.message)}`,
        )
    } else {
        request.log.info(`Client error: ${escapeLogText(error.message)}`)
    }

    const safeMessage =
        STATUS_CODES[status] ??
        (status < 500 ? "Bad Request" : "Internal Server Error")
    return sendError(
        reply,
        request,
        accept,
        status,
        safeMessage,
        { statusCode: status, error: safeMessage, message: safeMessage },
        safeMessage,
    )
}
