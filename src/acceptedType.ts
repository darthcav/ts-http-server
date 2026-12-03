import type { FastifyRequest } from "fastify"

/**
 * Returns the first of `types` that the request's `Accept` header accepts,
 * negotiated by `request.accepts()` of `@fastify/accepts`, or `false` when
 * it accepts none of them. `createServer()` always registers the plugin, so
 * {@link defaultErrorHandler} and {@link defaultRoutes} can rely on it.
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
    const type = request.accepts().type([...types])
    return types.find((candidate) => candidate === type) ?? false
}
