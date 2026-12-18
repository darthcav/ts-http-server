/**
 * A TypeScript HTTP server library built on Fastify for Node.js >= 26.
 *
 * @packageDocumentation
 */

export type { OidcVerifierOptions } from "./auth/oidc.ts"
export { createOidcVerifier } from "./auth/oidc.ts"
export type { AppConfig, AuthConfig } from "./config.ts"
export { readConfig } from "./config.ts"
export { default as defaultErrorHandler } from "./defaults/defaultErrorHandler.ts"
export { default as defaultFastifyOptions } from "./defaults/defaultFastifyOptions.ts"
export type { DefaultPluginsOptions } from "./defaults/defaultPlugins.ts"
export { default as defaultPlugins } from "./defaults/defaultPlugins.ts"
export type {
    DefaultRoutesOptions,
    HealthCheck,
    HealthCheckResult,
    HealthReport,
    HealthStatus,
} from "./defaults/defaultRoutes.ts"
export { default as defaultRoutes } from "./defaults/defaultRoutes.ts"
export { createMethodNotAllowedHandler } from "./handlers/methodNotAllowedHandler.ts"
export { createAuthHook } from "./hooks/authHook.ts"
export { default as logRequest } from "./hooks/logRequest.ts"
export { default as logResponse } from "./hooks/logResponse.ts"
export type { ServerOptions } from "./server.ts"
export { createServer } from "./server.ts"
export type {
    PackageMetadata,
    PluginEntry,
    ServerLocals,
    TokenClaims,
    TokenVerifier,
} from "./types.ts"
export { definePlugin } from "./utils/definePlugin.ts"
