/**
 * A TypeScript HTTP server library built on Fastify for Node.js >= 26.
 *
 * @packageDocumentation
 */

import defaultErrorHandler from "./defaults/defaultErrorHandler.ts"
import defaultFastifyOptions from "./defaults/defaultFastifyOptions.ts"
import defaultPlugins from "./defaults/defaultPlugins.ts"
import defaultRoutes from "./defaults/defaultRoutes.ts"
import { definePlugin } from "./definePlugin.ts"
import { createMethodNotAllowedHandler } from "./handlers/methodNotAllowedHandler.ts"
import { createAuthPreHandler } from "./hooks/authPreHandler.ts"
import onResponse from "./hooks/onResponse.ts"
import preHandler from "./hooks/preHandler.ts"
import launcher from "./launcher.ts"

export { createKeycloakVerifier } from "./auth/keycloak.ts"
export type {
    DefaultPluginsOptions,
    DefaultRoutesOptions,
    HealthCheck,
    HealthCheckResult,
    HealthStatus,
    KeycloakAuthConfig,
    KeycloakVerifierOptions,
    LauncherLocals,
    LauncherOptions,
    PackageMetadata,
    PluginEntry,
    TokenVerifier,
} from "./types.ts"

export {
    createAuthPreHandler,
    createMethodNotAllowedHandler,
    defaultErrorHandler,
    defaultFastifyOptions,
    defaultPlugins,
    defaultRoutes,
    definePlugin,
    launcher,
    onResponse,
    preHandler,
}
