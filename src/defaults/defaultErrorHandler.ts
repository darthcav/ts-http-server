import { STATUS_CODES } from "node:http"
import { isBoom } from "@hapi/boom"
import type { FastifyError, FastifyReply, FastifyRequest } from "fastify"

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
            return reply.type("text/html").view("_error", {
                menu_name: "",
                header: `HTTP error ${status} (${message})`,
                uri: request.url,
                status,
                message,
            })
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
 * - `text/html` — renders `_error.ejs` (requires `@fastify/view`).
 * - `application/json` — JSON payload.
 * - Otherwise — plain-text.
 *
 * For Boom errors the HTTP status code and payload come from `error.output`.
 * Boom itself replaces the message of `500` errors with a generic one, so
 * internal details never reach the client; Boom server (5xx) errors are logged
 * via `request.log.error` with their real message and stack.
 * For non-Boom errors the status is the error's own 4xx/5xx `statusCode`
 * (Fastify sets one on its errors, e.g. 400 for an invalid JSON body), else a
 * 4xx/5xx status already set on the reply, else 500. The real error is logged
 * (5xx via `request.log.error` with its stack, 4xx via `request.log.info`)
 * and the client receives only the generic HTTP status reason phrase (e.g.
 * `"Bad Request"`), so internal details are never leaked.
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
        // Use Boom's payload as is: copying `error.message` into it would undo
        // Boom's generic message for 500 errors and leak internal details.
        const { statusCode, payload } = error.output
        if (error.isServer) {
            request.log.error(`Server error: ${error.stack ?? error.message}`)
        }
        reply.status(statusCode)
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

    // Like Fastify's own error handler, prefer the status of the error (e.g.
    // 400 for an invalid JSON body, 415 for an unsupported content type), then
    // an error status already set on the reply, then 500.
    const status =
        errorStatus(error.statusCode) ?? errorStatus(reply.statusCode) ?? 500
    reply.status(status)

    // Log the real error server-side; never expose its message or stack to the
    // client. The response carries only the generic HTTP status reason phrase,
    // so non-Boom errors cannot leak internal details. Use Boom errors for
    // intentional, client-facing messages.
    if (status >= 500) {
        request.log.error(`Unhandled error: ${error.stack ?? error.message}`)
    } else {
        request.log.info(`Client error: ${error.message}`)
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
