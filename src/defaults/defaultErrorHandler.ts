import { Boom, isBoom, type Payload } from "@hapi/boom"
import type { FastifyReply, FastifyRequest } from "fastify"
import acceptedType from "../utils/acceptedType.ts"
import escapeLogText from "../utils/escapeLogText.ts"

/** Returns `code` when it is an HTTP error status (4xx or 5xx). */
function errorStatus(code: unknown): number | undefined {
    return typeof code === "number" && code >= 400 && code <= 599
        ? code
        : undefined
}

/**
 * Returns the thrown value as an `Error`, with the `statusCode` that
 * Fastify's errors carry. JavaScript can throw any value: a string or a
 * number becomes an `Error` without a stack, since a stack would point here
 * rather than to the `throw`.
 */
function toError(thrown: unknown): Error & { statusCode?: unknown } {
    if (thrown instanceof Error) {
        return thrown
    }
    let text: string
    try {
        text = String(thrown)
    } catch {
        text = Object.prototype.toString.call(thrown)
    }
    const error = new Error(`Non-error value thrown: ${text}`)
    delete error.stack
    return error
}

/**
 * Sends an error response in the format the request accepts: the
 * `_error` view for HTML, `body` for JSON, and `error :: message` as
 * plain text otherwise. The page shows `body.statusCode` and
 * `body.message`.
 */
async function sendError(
    request: FastifyRequest,
    reply: FastifyReply,
    body: Payload,
): Promise<void> {
    const { statusCode: status, message } = body
    const plainText = `${body.error} :: ${message}`
    // Error responses describe one request: no cache may keep or reuse them.
    reply.header("cache-control", "no-store")
    switch (acceptedType(request, ["html", "json"])) {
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
            return reply.type("application/json").send(body)
        default:
            return reply.type("text/plain").send(plainText)
    }
}

/**
 * Fastify error handler supporting Boom errors and generic errors.
 *
 * Negotiates the response format from the `Accept` header with
 * `request.accepts()`, so it needs `@fastify/accepts`, which
 * `createServer()` always registers (register it yourself to use the
 * handler on another Fastify instance):
 * - `text/html` — renders `_error.ejs` (requires `@fastify/view`). When
 *   it fails to render, the render error is logged and the response falls
 *   back to plain text, so file paths and template source never reach the
 *   client.
 * - `application/json` — JSON payload.
 * - Otherwise — plain text, `<error> :: <message>` (e.g.
 *   `Not Found :: Not Found`).
 *
 * Every error response is sent with `Cache-Control: no-store`.
 *
 * Boom errors answer with the status, headers, and payload of `error.output`
 * (e.g. `WWW-Authenticate`, `Allow`, or `Retry-After`). Boom
 * itself replaces the message of `500` errors with a generic one; Boom server
 * (5xx) errors are logged via `request.log.error` with their real message and
 * stack. Use Boom errors for intentional, client-facing messages.
 *
 * Other errors answer with their own 4xx/5xx `statusCode` (as Fastify's own
 * errors carry, e.g. 400 for an invalid JSON body), else a 4xx/5xx status
 * already set on the reply, else 500. They answer as a Boom error of that
 * status without a message would: the client receives the HTTP status reason
 * phrase (e.g. `"Bad Request"`, or `"Unknown"` for a status without one),
 * with Boom's generic message for `500`, never the error's message or stack;
 * the real error is logged (5xx via `request.log.error` with its stack, 4xx
 * via `request.log.info`), escaped with `escapeLogText()` since it can
 * carry client input. A thrown value that is not an `Error` (e.g. a string)
 * answers 500 the same way, and is logged as `Non-error value thrown: …`.
 *
 * @param thrown - What the route or hook threw: usually a Boom or Fastify
 *   error, but JavaScript can throw any value.
 * @param request - The Fastify request associated with the error.
 * @param reply - The Fastify reply used to send the error response.
 */
export default async function defaultErrorHandler(
    thrown: unknown,
    request: FastifyRequest,
    reply: FastifyReply,
): Promise<void> {
    const error = toError(thrown)
    let boom: Boom
    if (isBoom(error)) {
        if (error.isServer) {
            request.log.error(
                `Server error: ${escapeLogText(error.stack ?? error.message)}`,
            )
        }
        boom = error
    } else {
        // The same status precedence as Fastify's own error handler.
        const status =
            errorStatus(error.statusCode) ??
            errorStatus(reply.statusCode) ??
            500
        if (status >= 500) {
            request.log.error(
                `Unhandled error: ${escapeLogText(error.stack ?? error.message)}`,
            )
        } else {
            request.log.info(`Client error: ${escapeLogText(error.message)}`)
        }
        // A Boom error without a message: the client gets the reason phrase
        // of the status, never the message of the error.
        boom = new Boom(undefined, { statusCode: status })
    }

    // Send Boom's payload as is: copying `error.message` into it would undo
    // Boom's generic message for 500 errors.
    const { statusCode, headers, payload } = boom.output
    reply.status(statusCode).headers(headers)
    return sendError(request, reply, payload)
}
