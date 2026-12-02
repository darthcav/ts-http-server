/**
 * A TypeScript HTTP server library built on Fastify for Node.js >= 26.
 *
 * @packageDocumentation
 */

export { createKeycloakVerifier } from "./auth/keycloak.ts"
export { default as defaultErrorHandler } from "./defaults/defaultErrorHandler.ts"
export { default as defaultFastifyOptions } from "./defaults/defaultFastifyOptions.ts"
export { default as defaultPlugins } from "./defaults/defaultPlugins.ts"
export { default as defaultRoutes } from "./defaults/defaultRoutes.ts"
export { definePlugin } from "./definePlugin.ts"
export { createMethodNotAllowedHandler } from "./handlers/methodNotAllowedHandler.ts"
export { createAuthHook } from "./hooks/authHook.ts"
export { default as logRequest } from "./hooks/logRequest.ts"
export { default as logResponse } from "./hooks/logResponse.ts"
export { createServer } from "./server.ts"
export type {
    AuthOptions,
    DefaultPluginsOptions,
    DefaultRoutesOptions,
    HealthCheck,
    HealthCheckResult,
    HealthReport,
    HealthStatus,
    KeycloakAuthConfig,
    KeycloakVerifierOptions,
    PackageMetadata,
    PluginEntry,
    ServerLocals,
    ServerOptions,
    TokenClaims,
    TokenVerifier,
} from "./types.ts"
