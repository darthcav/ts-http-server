import type {
    FastifyPluginAsync,
    FastifyPluginCallback,
    FastifyPluginOptions,
} from "fastify"
import type { PluginEntry } from "./types.ts"

/**
 * Creates a plugin entry for the plugins `Map` of {@link createServer}, checking
 * `opts` against the options type of `plugin`: a misspelled or mistyped
 * option does not compile. The options type is inferred from `plugin` only.
 *
 * ```ts
 * plugins.set("@fastify/cors", definePlugin(FastifyCors, { origin: false }))
 * ```
 *
 * The entry is a plain `{ plugin, opts }` object: its `opts` can be read
 * and replaced later, but options changed that way are not checked.
 *
 * @param plugin - The Fastify plugin function to register.
 * @param opts - The options to register it with; omitted when `undefined`.
 * @returns The plugin entry, typed with the plugin's options.
 */
export function definePlugin<Options extends FastifyPluginOptions>(
    plugin: FastifyPluginCallback<Options> | FastifyPluginAsync<Options>,
    opts?: NoInfer<Options>,
): PluginEntry<Options> {
    return opts === undefined ? { plugin } : { plugin, opts }
}
