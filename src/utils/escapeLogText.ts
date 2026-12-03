import { sanitizeControlSequences } from "@logtape/logtape"

/**
 * Escapes client- or error-supplied text for a log message built by string
 * interpolation, so it is logged literally, on one line (CWE-117):
 *
 * - control characters (C0 and C1, CR and LF included) and ANSI escape
 *   sequences become visible escapes such as `\n` or `\x1b`, through
 *   LogTape's `sanitizeControlSequences`; so do the Unicode line and paragraph
 *   separators (U+2028, U+2029);
 * - `{`, `}` and `%` are doubled: the `@logtape/fastify` adapter reads a
 *   string message as a printf format (`%s`, `%%`), then LogTape as a message
 *   template (`{prop}`), so unescaped they could hide or rewrite text.
 *
 * Use it for messages logged through `request.log` or `reply.log`.
 *
 * @param value - The text to escape.
 * @returns The escaped text.
 */
export default function escapeLogText(value: string): string {
    return sanitizeControlSequences(value, {
        newlines: "escape",
        sgr: "escape",
    })
        .replace(
            /[\u{2028}\u{2029}]/gu,
            (c) => `\\u${c.charCodeAt(0).toString(16)}`,
        )
        .replace(/[{}%]/g, "$&$&")
}
