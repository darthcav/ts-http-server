import accepts from "accepts"
import type { FastifyRequest } from "fastify"

/**
 * Returns the first of `types` that the request's `Accept` header accepts,
 * negotiated by the `accepts` package that `@fastify/accepts` wraps, or
 * `false` when it accepts none of them. Unlike `request.accepts()`, it
 * works without the `@fastify/accepts` plugin, so {@link defaultErrorHandler}
 * and {@link defaultRoutes} do not depend on the caller registering it.
 *
 * Not re-exported from `src/index.ts`.
 *
 * @param request - The Fastify request.
 * @param types - The candidate types, as extensions (`html`) or MIME types.
 * @returns The preferred candidate, or `false`.
 */
export default function acceptedType<Type extends string>(
    request: FastifyRequest,
    types: readonly Type[],
): Type | false {
    const type = accepts(request.raw).type([...types])
    return types.find((candidate) => candidate === type) ?? false
}
