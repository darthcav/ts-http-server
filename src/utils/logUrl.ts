/**
 * Returns the path of a request URL for the access log: a non-empty query
 * string is replaced with `?…`, since it often carries tokens, e-mail
 * addresses, or other personal data.
 *
 * @param url - The request URL (`request.url`: path and query).
 * @returns The path, followed by `?…` when the URL has a query.
 */
export function logPath(url: string): string {
    const query = url.indexOf("?")
    if (query < 0) {
        return url
    }
    return query === url.length - 1
        ? url.slice(0, query)
        : `${url.slice(0, query)}?…`
}

/**
 * Returns a `Referer` header value for the access log: the origin and path
 * of the URL, without its credentials, query, or fragment. A value that is
 * not a URL with an origin keeps everything before its query.
 *
 * @param referer - The `Referer` header value.
 * @returns The reduced value.
 */
export function logReferer(referer: string): string {
    const url = URL.parse(referer)
    if (url && url.origin !== "null") {
        return `${url.origin}${url.pathname}`
    }
    return logPath(referer.replace(/#.*/s, ""))
}
