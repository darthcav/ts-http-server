import { STATUS_CODES } from "node:http"
import { isBoom } from "@hapi/boom"
import type { FastifyError, FastifyReply, FastifyRequest } from "fastify"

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
 * For non-Boom errors a 500 is used unless the reply already has a valid
 * 4xx/5xx status; the real error is logged via `request.log.error` and the
 * client receives only the generic HTTP status reason phrase (e.g.
 * `"Internal Server Error"`), so internal details are never leaked.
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

    if (!reply.statusCode || reply.statusCode < 400 || reply.statusCode > 599) {
        reply.status(500)
    }

    // Log the real error server-side; never expose its message or stack to the
    // client. The response carries only the generic HTTP status reason phrase,
    // so non-Boom errors cannot leak internal details. Use Boom errors for
    // intentional, client-facing messages.
    request.log.error(`Unhandled error: ${error.stack ?? error.message}`)

    const status = reply.statusCode
    const safeMessage = STATUS_CODES[status] ?? "Internal Server Error"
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
