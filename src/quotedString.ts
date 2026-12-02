/**
 * Returns `value` as an HTTP quoted-string (RFC 9110 §5.6.4): between double
 * quotes, with `"` and `\` escaped by a backslash.
 *
 * @param value - The text to quote.
 * @returns The quoted text.
 */
export default function quotedString(value: string): string {
    return `"${value.replace(/["\\]/g, "\\$&")}"`
}
