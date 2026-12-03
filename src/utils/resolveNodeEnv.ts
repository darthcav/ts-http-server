import { env } from "node:process"

/**
 * Returns `nodeEnv` when given, else the process's `NODE_ENV`, trimmed,
 * or `development` when it is unset or empty: the environment that
 * {@link defaultPlugins}, {@link defaultRoutes} and
 * {@link createKeycloakVerifier} assume when the caller does not pass one.
 *
 * Not re-exported from `src/index.ts`.
 *
 * @param nodeEnv - The environment the caller passed, if any.
 * @returns The environment name.
 */
export default function resolveNodeEnv(nodeEnv: string | undefined): string {
    return nodeEnv ?? (env["NODE_ENV"]?.trim() || "development")
}
