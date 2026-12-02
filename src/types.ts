import type {
    FastifyPluginAsync,
    FastifyPluginCallback,
    FastifyPluginOptions,
} from "fastify"

/**
 * A plugin entry combining a Fastify plugin function with its options,
 * stored in the plugins `Map` passed to {@link createServer}. Create it with
 * {@link definePlugin}, which checks the options against the plugin's own
 * options type.
 *
 * @typeParam Options - The options type of the plugin. It defaults to
 * `any`, so that a plugins `Map` can hold the entries of every plugin;
 * {@link definePlugin} returns the entry with the plugin's own options type.
 */
// biome-ignore lint/suspicious/noExplicitAny: the options types vary per plugin; only any lets a plugins Map hold every plugin's entry
export type PluginEntry<Options extends FastifyPluginOptions = any> = {
    /** The Fastify plugin function to register. */
    plugin: FastifyPluginCallback<Options> | FastifyPluginAsync<Options>
    /** Optional options forwarded to the plugin on registration. */
    opts?: Options | undefined
}

/**
 * Configuration for Keycloak-backed JWT authentication.
 */
export type KeycloakAuthConfig = {
    /** Keycloak server base URL, e.g. `https://auth.example.com`. */
    url: string
    /** Keycloak realm name. */
    realm: string
    /**
     * Client ID registered in the realm. Used as the expected `aud` (audience)
     * claim when verifying bearer tokens, so tokens minted for other clients in
     * the same realm are rejected.
     */
    clientId: string
}

/**
 * The claims of an accepted token, e.g. the payload of a JWT, as a
 * {@link TokenVerifier} returns them. Handlers read them as
 * `request.tokenClaims`.
 */
export type TokenClaims = Readonly<Record<string, unknown>>

/**
 * Async function that verifies a bearer token from the `Authorization` header.
 *
 * Return the token's claims to allow the request, or `undefined` to reject
 * it with the default 401 response. The auth hook stores the claims as
 * `request.tokenClaims`. It accepts only an object: any other value
 * (`true` included, from a JavaScript verifier) rejects the request. A
 * thrown error answers through {@link defaultErrorHandler} instead (e.g. a
 * Boom error with its own status).
 */
export type TokenVerifier = (
    authorizationHeader: string | undefined,
) => Promise<TokenClaims | undefined>

/**
 * Package metadata, e.g. the contents of `package.json`. The default routes
 * and the OpenAPI document read `name`, `version` and `description`, and
 * leave out a value that is not a string (a JavaScript caller can pass
 * anything); the views get the whole object.
 */
export type PackageMetadata = {
    /** Package name: the `serviceId` of `/health` and part of the `/api/` welcome message. */
    name?: string | undefined
    /** Package version: the `version` of `/health` and of the OpenAPI document. */
    version?: string | undefined
    /** Package description, shown in `/health` and on the home page. */
    description?: string | undefined
    /** Any other `package.json` field. */
    [key: string]: unknown
}

/**
 * Application locals decorated onto the Fastify instance and available
 * throughout the request lifecycle.
 *
 * It has no index signature, so a misspelled key (e.g. `pkgs`) does
 * not compile. Add the locals of your application by declaration merging:
 *
 * ```ts
 * declare module "@darthcav/ts-http-server" {
 *     interface ServerLocals {
 *         region: string
 *     }
 * }
 * ```
 */
export interface ServerLocals {
    /** Package metadata (e.g. contents of `package.json`). */
    pkg?: PackageMetadata | undefined
}

/**
 * Bearer-token authentication settings of {@link createServer} and
 * {@link createAuthHook}. {@link defaultPlugins} takes the same
 * object to document the protected routes in the OpenAPI document.
 */
export type AuthOptions = {
    /**
     * Picomatch glob patterns for the routes that require bearer-token
     * authentication through `verifyToken`. They are matched
     * against the route's URL pattern (e.g. `/api/users/:id`), not the
     * request path. When empty, authentication is disabled.
     *
     * Example: `["/api/**"]`
     */
    paths: readonly string[]
    /**
     * Verifies the `Authorization` header of each request to a protected
     * route, e.g. {@link createKeycloakVerifier}.
     */
    verifyToken: TokenVerifier
    /**
     * Protection-space label used in the `WWW-Authenticate` challenge (RFC 6750).
     * Typically the Keycloak realm name. Defaults to `"api"` when omitted.
     */
    realm?: string | undefined
}

/**
 * Fastify module augmentation that exposes {@link ServerLocals} as a
 * first-class decorator on every `FastifyInstance`, and the
 * {@link TokenClaims} of the request on every `FastifyRequest`.
 *
 * {@link createServer} registers them via `fastify.decorate(...)` and
 * `fastify.decorateRequest(...)`. The augmentation is intentional: route
 * handlers and hooks reach them as `request.server.locals` and
 * `request.tokenClaims` without casts. It applies to every Fastify
 * instance of a program that imports this package, including instances
 * `createServer` did not create, which do not have them. `locals` is
 * `readonly`: replace its fields, not the object.
 */
declare module "fastify" {
    interface FastifyInstance {
        readonly locals: ServerLocals
    }
    interface FastifyRequest {
        /**
         * The claims that `auth.verifyToken` returned for the request's
         * bearer token, set by the auth hook on the routes `auth.paths`
         * protects; `undefined` on every other route.
         */
        tokenClaims: TokenClaims | undefined
    }
}
