# @darthcav/ts-http-server

[![Node][node-version]][node-url] [![npm][npm-image]][npm-url] ![CI][ci-badge]
[![Coverage][coverage-badge]][coverage-url]

A TypeScript library for Node.js >= 26 that builds [Fastify](https://fastify.dev/) servers with
secure defaults (plugins, routes, error handling, OpenID Connect authentication), and a ready-to-run
server built with it, also published as a container image.

## Documentation

[API Documentation][pages-url]

## Features

- Native TypeScript execution (Node.js type stripping, no transpiler needed at runtime)
- Strict TypeScript configuration with isolated declarations
- Content negotiation for error responses (HTML / JSON / plain-text), with `@fastify/accepts`, which
  `createServer()` always registers, so your routes can call `request.accepts()` too
- Error responses never expose internal error messages: Boom errors keep their client-facing
  payload, and any other error answers as a Boom error of its status without a message would: the
  status reason phrase (e.g. `400 Bad Request` for an invalid JSON body), or Boom's generic message
  for a `500`
- Access logging via the `logRequest` (`debug`, as each request arrives) and `logResponse` hooks —
  `info` for 2xx/3xx, `error` for 4xx/5xx; client-supplied text (URL, `Referer`, `User-Agent`, a
  request ID taken from a header, error messages) is logged literally, on one line. URLs are logged
  without their query (shown as `?…`), and `Referer` as origin and path, since query strings often
  carry tokens or personal data
- Default plugin set: CORS, compression, ETag, Helmet CSP, a `Permissions-Policy` header, EJS views,
  static files, Swagger, and Swagger UI
- Static files served from `src/public/`, except dotfiles and hidden directories (e.g. `.env`,
  `.well-known/`)
- Home and error pages built on Bootstrap 5 that load nothing from other origins (Bootstrap's CSS
  ships with the package), with a navbar button for auto (system), light, or dark mode
- Optional bearer-token authentication (JWTs of an OpenID Connect provider, such as Keycloak, or a
  custom verifier) for the routes listed by URL or prefix, or marked with `config: { auth: true }`
- Default `GET /health` endpoint reporting service status and runtime/environment information as
  `application/health+json` (IETF Health Check Response Format), with pluggable dependency checks
  that downgrade the status and return `503` on failure
- A 120-second request timeout (`408 Request Timeout`), so a client that stalls its request cannot
  hold the connection open (override it through the `fastifyOptions` of `createServer`), and a cap
  of 10 000 concurrent connections (the `maxConnections` option: an integer from 1, or `Infinity`
  for no limit), kept below the file descriptor limit
- `createServer` returns the `FastifyInstance` without listening, so the application chooses where
  it listens, tests can use `inject()`, and it can be closed on shutdown (e.g. from the `shutdown`
  option of `main()` in `@darthcav/ts-utils`)
- Biome for linting and formatting
- Built-in Node.js test runner
- TypeDoc for API documentation
- GitHub Actions CI/CD workflows

## Installation

```shell
npm install @darthcav/ts-http-server
```

## Usage

```ts
import { createServer, defaultPlugins, defaultRoutes } from "@darthcav/ts-http-server"
import { getConsoleLogger, main } from "@darthcav/ts-utils"
import type { FastifyInstance } from "fastify"
import pkg from "./package.json" with { type: "json" }

const logger = await getConsoleLogger(pkg.name, "info")

let fastify: FastifyInstance | undefined

main(pkg.name, logger, {
    // Resolves once the server listens; a listen error (e.g. EADDRINUSE)
    // rejects it, so main() logs it, shuts down, and exits with status 1.
    launcher: async () => {
        const locals = { pkg }
        const plugins = defaultPlugins({ locals })
        const routes = defaultRoutes()

        fastify = createServer({ logger, locals, plugins, routes })
        await fastify.listen({ host: "localhost", port: 8888 })
    },
    // Runs once on SIGINT/SIGTERM or a fatal error, before main() flushes the
    // logs and exits.
    shutdown: async () => {
        await fastify?.close()
    },
})
```

`createServer` creates the Fastify instance without starting it, so the caller decides where it
listens. Give `listen` a host that is not empty: Node listens on every interface for an empty one.
In tests, `await fastify.ready()` and `fastify.inject()` serve requests without opening a port.

### Plugins

`createServer` registers `@fastify/accepts` itself (the error handler and the default routes
negotiate the response format with `request.accepts()`), then its `plugins` in order; plugins that
also list `@fastify/accepts` are rejected. `plugins`, `routes` and `decorators` take any iterable of
`[name, value]` pairs: the `Map`s of `defaultPlugins()` and `defaultRoutes()`, or arrays. A name may
appear only once (`createServer` throws otherwise), and they are read when `createServer` is called,
so entries added later are not registered. Create an entry with `definePlugin(plugin, opts)`: it
checks `opts` against the plugin's own options type, so a misspelled or mistyped option does not
compile.

```ts
import FastifyRateLimit from "@fastify/rate-limit"
import { defaultPlugins, definePlugin } from "@darthcav/ts-http-server"

const plugins = defaultPlugins({ locals })
plugins.set("@fastify/rate-limit", definePlugin(FastifyRateLimit, { max: 100, timeWindow: "1 minute" }))
```

Or as an array, keeping the defaults:

```ts
const plugins = [
    ...defaultPlugins({ locals }),
    ["@fastify/rate-limit", definePlugin(FastifyRateLimit, { max: 100, timeWindow: "1 minute" })],
] as const
```

An entry is a plain `{ plugin, opts }` object, so the options of a default plugin can be read and
replaced (see the `dotfiles` example below); options changed that way are not checked.

### Customizing the server

`defaultPlugins()` and `defaultRoutes()` return `Map`s keyed by name, and `createServer` registers
what you pass it: start from the defaults and add, replace or remove entries by name.

```ts
const plugins = defaultPlugins({ locals })
plugins.delete("@fastify/etag") // remove a default plugin
plugins.set("@fastify/rate-limit", definePlugin(FastifyRateLimit, { max: 100 })) // add one

const routes = defaultRoutes()
// replace one
routes.set("INDEX", {
    method: "GET",
    url: "/",
    handler: async (_request, reply) => reply.redirect("/api/"),
})
routes.delete("HEALTH") // remove one, with its 405 route
routes.delete("HEALTH_405")
routes.set("USERS", { method: "GET", url: "/api/users", handler: listUsers }) // add one
```

The plugins of `defaultPlugins()` are `@fastify/compress`, `@fastify/cors`, `@fastify/etag`,
`@fastify/helmet`, `permissions-policy`, `@fastify/view`, `@fastify/static` and, when `docs` is
enabled, `@fastify/swagger` and `@fastify/swagger-ui`. The routes of `defaultRoutes()` are:

| Name             | Route                                                                      |
| ---------------- | -------------------------------------------------------------------------- |
| `INDEX`          | `GET /` (and `HEAD`): the home page, rendered with `@fastify/view`         |
| `INDEX_405`      | `DELETE`, `PATCH`, `POST`, `PUT` and `OPTIONS /`: `405 Method Not Allowed` |
| `API_INDEX`      | `GET /api/` (and `HEAD`): the JSON welcome message                         |
| `API_INDEX_405`  | The other methods of `/api/`: `405`                                        |
| `HEALTH`         | `GET /health` (and `HEAD`): the health report                              |
| `HEALTH_405`     | The other methods of `/health`: `405`                                      |
| `DEVTOOLS_PROBE` | `GET /.well-known/appspecific/com.chrome.devtools.json`: an empty `204`    |

- **Replace by name.** A route under a new name at the URL and method of a default route makes
  `ready()` and `listen()` reject with `FST_ERR_DUPLICATED_ROUTE`: set the default route's name, or
  delete it first.
- **Remove dependent defaults together.** `INDEX` and the HTML error pages render with
  `@fastify/view`: without it, `GET /` answers `500`, and the error pages fall back to plain text
  and log the render error. `@fastify/swagger-ui` needs `@fastify/swagger`.
- **Wrap plugins that share their decorators or hooks with `fastify-plugin`.** Fastify encapsulates
  each plugin: what it adds with `decorate` or `addHook` stays inside it, so the `routes` don't see
  it. Wrapped with `fastify-plugin`, it applies to the whole server:

    ```ts
    import fp from "fastify-plugin"

    plugins.set(
        "db",
        definePlugin(
            fp(async (fastify) => {
                fastify.decorate("db", await connect())
            }),
        ),
    )
    ```

- **`decorators` adds instance decorators** (`fastify.decorate`) before the plugins load: their
  values can't come from a plugin, and a name already taken (`locals`, or a decorator of a plugin,
  such as `view`) fails with `FST_ERR_DEC_ALREADY_PRESENT`. Type them, and the request decorators
  below, by declaration merging:

    ```ts
    declare module "fastify" {
        interface FastifyInstance {
            db: Database
        }
        interface FastifyRequest {
            tenant: string | undefined
        }
    }
    ```

- **Hooks and request or reply decorators** go in a plugin wrapped with `fastify-plugin`, or on the
  instance `createServer` returns, before `listen()`. They apply to every route, the default ones
  included:

    ```ts
    const fastify = createServer({ logger, locals, plugins, routes })
    fastify.decorateRequest("tenant", undefined)
    fastify.addHook("preHandler", async (request) => {
        request.tenant = tenantOf(request)
    })
    await fastify.listen({ host: "localhost", port: 8888 })
    ```

- **The error and not-found handlers** are the `errorHandler` and `notFoundHandler` options. Fastify
  throws for a second not-found handler in the root scope and warns about a second error handler, so
  `setNotFoundHandler()` and `setErrorHandler()` on the returned instance can't replace them. By
  default, the not-found handler throws a Boom `404` and `defaultErrorHandler` answers it. To handle
  some errors and leave the others to the default, return `defaultErrorHandler`:

    ```ts
    import { createServer, defaultErrorHandler } from "@darthcav/ts-http-server"

    const fastify = createServer({
        logger,
        locals,
        plugins,
        routes,
        errorHandler: async (error, request, reply) => {
            if (error instanceof QuotaError) {
                return reply.code(429).send({ message: "Too many requests" })
            }
            return defaultErrorHandler(error, request, reply)
        },
        notFoundHandler: async (_request, reply) => reply.code(404).type("text/plain").send("Nothing here"),
    })
    ```

### Locals

`locals` (`ServerLocals`) holds the application data (`pkg`, the package metadata), and handlers
read it as `request.server.locals`. The server settings are options of `createServer` instead
(`verifyToken`, `authPaths`, `maxConnections`). It has no index signature, so a misspelled key does
not compile. Declare the locals of your application by declaration merging:

```ts
declare module "@darthcav/ts-http-server" {
    interface ServerLocals {
        region: string
    }
}
```

The package augments Fastify's `FastifyInstance` with `locals` (`readonly`), `FastifyRequest` with
`tokenClaims`, and the route `config` with `auth` on purpose, so handlers and hooks reach them
without casts. The augmentation applies to every Fastify instance of a program that imports the
package, including instances that `createServer` did not create, which do not have them.

### Views, static files, and OpenAPI document

The `defaultPlugins` function serves the EJS views and static files shipped in the package's `src/`
folder. To use your own, pass a `baseDir` whose `src/` folder holds `views/` and `public/` (an empty
`baseDir` throws a `TypeError`; leave it out for the default):

```ts
const plugins = defaultPlugins({ locals, baseDir: import.meta.dirname })
```

The views get a default context (`pkg`, `docs`, `production`, and `menu`) and render inside
`layout.ejs` when the `views/` folder holds one; [`src/views/`](src/views/README.md) describes both,
and the variables of each view.

`@fastify/swagger` builds the OpenAPI 3.1 document (`/docs/json`, shown by Swagger UI at `/docs`)
from the route schemas, so it lists the routes you add next to the default ones; give a route
`schema: { hide: true }` to leave it out. The default routes declare their responses, which Fastify
also uses to serialize them, and the document shares their error, health report, and welcome message
schemas in `components.schemas`. Its `info.version` is `locals.pkg.version`. The operations of the
routes that set `config.auth` get a `401` response and the `bearerAuth` security requirement (an
HTTP `bearer` scheme), so Swagger UI's **Authorize** button sends a token with them.

The default views use Bootstrap's CSS from `/vendor/bootstrap/bootstrap.min.css`, a copy in
`src/public/vendor/bootstrap/`, so the global Content Security Policy allows scripts, styles, and
fonts from the server only, without `'unsafe-inline'`. Views of your own `baseDir` that load them
from a CDN, or use `<style>` elements or `style` attributes, need the matching sources in the
`@fastify/helmet` options.

`@fastify/static` does not serve dotfiles or files in hidden directories: a request for
`/.well-known/security.txt` gets a `404`. To serve them, set the plugin's `dotfiles` option to
`"allow"`:

```ts
const plugins = defaultPlugins({ locals })
const statics = plugins.get("@fastify/static")
if (statics) {
    statics.opts = { ...statics.opts, dotfiles: "allow" }
}
```

### Compression

`@fastify/compress` compresses responses on every route, but decompresses request bodies only on the
routes that ask for it, and only `gzip` and `deflate`: the size limit (`bodyLimit`) bounds the
inflated body that the server keeps, not the inflation work, so routes that never read a body must
not inflate one. A route that accepts compressed bodies sets `decompress`:

```ts
routes.set("UPLOAD", {
    method: "POST",
    url: "/api/upload",
    decompress: {}, // gzip and deflate bodies; others answer 415
    handler: async (request) => ({ received: request.body }),
})
```

`createServer()` adds the `routes` once the `plugins` have loaded, so the `onRoute` options of the
plugins (`decompress`, `compress`, a per-route `helmet`, …) apply to them.

### CORS

Cross-origin requests are **disabled by default** (`@fastify/cors` is configured with
`origin: false`, i.e. same-origin only). To allow specific origins, pass a `cors` option — forwarded
to `@fastify/cors` — with an explicit allowlist:

```ts
const plugins = defaultPlugins({
    locals,
    cors: { origin: ["https://app.example.com"], credentials: true },
})
```

Avoid `origin: true` in production: it reflects any `Origin` header back, allowing every site to
make cross-origin requests.

### 405 Method Not Allowed

Use `createMethodNotAllowedHandler` to answer the catch-all method route of a path with a
`405 Method Not Allowed` response whose `Allow` header lists the permitted methods:

```ts
import { createMethodNotAllowedHandler } from "@darthcav/ts-http-server"

routes.set("INDEX_405", {
    method: ["DELETE", "PATCH", "POST", "PUT", "OPTIONS"],
    url: "/",
    handler: createMethodNotAllowedHandler(["GET", "HEAD"]), // Allow: GET, HEAD
})
```

### Health checks

The default `GET /health` route returns an `application/health+json` report following the IETF
[Health Check Response Format for HTTP APIs][health-check-rfc]. By default it reports
`status: "pass"` together with service metadata (`version`, `serviceId`, …), process `uptime`, and
runtime `environment` and `memory` information (left out when the process cannot read it, e.g. once
it runs out of file descriptors). The `HealthReport` type describes the body.

To monitor dependencies, pass `healthChecks` to `defaultRoutes`. Each check is an object with a
`name` (conventionally `componentName:measurementName`) and a `run` function returning a
`HealthCheckResult`; checks run concurrently on every request. A check that throws is reported as
`fail` with the generic `output` `"Check failed"`, and its error is logged on the server: error
messages often name internal hosts, ports, or users, and `/health` is usually public. To give
clients a message of your own, return `{ status: "fail", output: "…" }`. A check that resolves to
something other than a `HealthCheckResult` (not an object, a `status` other than `pass`, `warn`, or
`fail`, or a `componentId`, `componentType`, `observedUnit`, or `output` that is not a string) is
reported as `fail` with the `output` `"Invalid check result"` and logged, so a broken check cannot
report the service healthy:

```ts
import { defaultRoutes, type HealthCheck } from "@darthcav/ts-http-server"

const healthChecks: HealthCheck[] = [
    {
        name: "database:responseTime",
        run: async () => {
            const start = performance.now()
            await db.query("SELECT 1")
            return {
                status: "pass",
                componentType: "datastore",
                observedValue: Math.round(performance.now() - start),
                observedUnit: "ms",
            }
        },
    },
    {
        name: "cache:availability",
        run: async () => ({ status: (await cache.ping()) ? "pass" : "warn" }),
    },
]

const routes = defaultRoutes({ healthChecks })
```

The results are grouped under the `checks` object keyed by `name`. The overall `status` is the worst
of all check statuses (`fail` > `warn` > `pass`). The endpoint responds with HTTP `200` for `pass`
and `warn`, and `503 Service Unavailable` for `fail`, so load balancers and orchestrators can probe
it directly. `/health` is public.

Besides the service metadata, the report shows runtime details: the Node.js version, platform,
architecture, process ID, `NODE_ENV`, uptime, and memory figures. They help operators, and attackers
too. To keep them from anonymous clients, protect `/health` (see [Authentication](#authentication)):
`authPaths: ["/api/*", "/health"]`, or `AUTH_PATHS=/api/*,/health` for the bundled server. Load
balancer and orchestrator probes then need a token, or get a `401`, and so does the
[container health check](#container-health-check), which expects a `2xx`: leave it out, or point it
at a public route such as `/`. The report is sent with `Cache-Control: no-store`, as are `/api/` and
every error response of `defaultErrorHandler`, so no cache keeps it.

Each check has 5 seconds to finish; set `healthCheckTimeout` (milliseconds) to change it:
`defaultRoutes({ healthChecks, healthCheckTimeout: 2000 })`. A check still running then is reported
as `fail` with the `output` `"Check timed out"` and logged, so a hanging dependency cannot hold the
response. `run` gets an `AbortSignal` that aborts then, and only then: pass it on (e.g.
`fetch(url, { signal })`) so the check stops too, or give your clients their own timeouts. The
checks run on every request, without a cache; for a public `/health`, consider
[`@fastify/rate-limit`](https://github.com/fastify/fastify-rate-limit).

[health-check-rfc]: https://datatracker.ietf.org/doc/html/draft-inadarei-api-health-check-06

### Authentication

Routes that require a bearer token are marked with `config: { auth: true }`, or listed in the
`authPaths` option of `createServer`, and `createServer` gets a `verifyToken` function that checks
the tokens. `createOidcVerifier` creates one for an OpenID Connect provider (Keycloak, Auth0,
Microsoft Entra ID, Okta, Zitadel, Authentik, …):

```ts
import { createOidcVerifier, createServer, defaultPlugins, defaultRoutes } from "@darthcav/ts-http-server"

const verifyToken = createOidcVerifier({
    issuer: "https://auth.example.com/realms/my-realm",   // the iss claim of the tokens
    audience: "my-api",   // this API at the provider, verified as the aud claim
    logger,
})

const locals = { pkg }
const plugins = defaultPlugins({ locals })
const routes = defaultRoutes().set("ME", {
    method: "GET",
    url: "/api/me",
    handler: async (request) => ({ user: request.tokenClaims?.["sub"] }),
})

const fastify = createServer({
    logger,
    locals,
    verifyToken,
    authPaths: ["/api/*", "/health"],
    plugins,
    routes,
})
```

An `authPaths` entry that ends in `*` protects every route whose URL starts with the text before it,
and the URL without the `/*` (`/api/*` protects `/api/me` and `/api`, the URL of the `/` route of a
plugin with the prefix `/api`); any other entry protects the routes of that exact URL (`/health`,
with its `HEAD` and `405` routes). The entries are compared with the route URLs as registered,
plugin prefix included (`/users/:id`), case-sensitively unless the router is not
(`caseSensitive: false` in the `routerOptions` of `fastifyOptions`), not with request paths, once,
when the routes are added: the matching routes get `config: { auth: true }`, so the routes of your
plugins are covered too, and the OpenAPI document marks them. An entry must start with `/` and may
hold `*` only at its end, and an entry that matches no route (a typo) makes `ready()` and `listen()`
reject. The server logs the URLs of the routes that `authPaths` protects when it is ready. A route
can also set `config: { auth: true }` itself
(`fastify.get(url, { config: { auth: true } }, handler)` in a plugin).

Mind what a prefix covers: `@fastify/static` serves `src/public/` through a `/*` route, so `/*` also
protects the stylesheets, scripts, and favicon of the pages (anonymous visitors get unstyled pages),
and `/docs/*` would protect the files of Swagger UI, which a browser requests without a token: turn
the docs off with `docs: false` (`ENABLE_DOCS=false`) instead.

Every request to a protected route must carry `Authorization: Bearer <token>` (the scheme in any
letter case). The check runs as an `onRequest` hook, before the request body is read, so an
unauthenticated request gets `401`, never a `400` for its body. Every other route is public, even
when the request carries a token, and a request that matches no route gets a `404` without a token
check. A `405` route that shares the URL of a protected route (see
[405 Method Not Allowed](#405-method-not-allowed)) needs protecting too, or anonymous clients learn
its allowed methods; `authPaths` covers it. A protected route answers `401` while a path that no
route matches answers `404`, so anonymous clients can tell which protected routes exist: keep
secrets out of route paths.

A request without a bearer token gets `401 Unauthorized` with the RFC 6750 challenge
`WWW-Authenticate: Bearer`, without calling the verifier; a rejected token gets
`Bearer error="invalid_token"`. Without `verifyToken`, a protected route makes `ready()` and
`listen()` reject, so it is never served without the check. The bundled server (`npm start` or the
container image) protects the routes of `AUTH_PATHS` with the provider of `OIDC_ISSUER` and
`OIDC_AUDIENCE` (see [Configuration](#configuration)), and none without them.

#### OpenID Connect providers

`createOidcVerifier` reads the provider's discovery document
(`<issuer>/.well-known/openid-configuration`) on the first verification, then fetches the public
keys of its `jwks_uri`, caches them, and refetches them when the provider rotates its keys. The
document must name the same issuer. After a failure to get the document or the keys, it does not ask
the provider again for 10 seconds, and rejects the tokens that its cached keys cannot verify
meanwhile. The `issuer` is compared with the `iss` claim exactly as given:

| Provider           | `issuer`                                                                                                                       | `audience`                               |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------- |
| Keycloak           | `https://<host>/realms/<realm>` (`/auth/realms/<realm>` before Keycloak 17)                                                    | the client ID (with an audience mapper)  |
| Auth0              | `https://<tenant>.<region>.auth0.com/` (with the trailing slash)                                                               | the API identifier                       |
| Microsoft Entra ID | `https://login.microsoftonline.com/<tenant-id>/v2.0` (v2.0 access tokens: `accessTokenAcceptedVersion: 2` in the app manifest) | the client ID (GUID) of the API          |
| Okta               | `https://<org>.okta.com/oauth2/default` (a custom authorization server)                                                        | the audience of the authorization server |

It accepts tokens signed with an asymmetric algorithm (`RS*`, `PS*`, `ES*`, `EdDSA`, `Ed25519`) that
carry `exp` and `iat`; the time claims allow 5 seconds of clock skew. It rejects the tokens that are
typed as something other than an access token: a JWT header `typ` other than `at+jwt` (RFC 9068) or
`JWT` (e.g. `logout+jwt`), and a `typ` claim other than `Bearer` (Keycloak's ID tokens carry `ID`).
Providers that type neither issue ID tokens that look like access tokens, with the client ID as
their audience: set `audience` to the identifier of the API, not to the client ID of a front end,
where the provider has one. Opaque (non-JWT) access tokens, such as Google's or those of Okta's org
authorization server, cannot be verified locally and are rejected; write a custom verifier that
calls the provider's introspection endpoint for them.

The `issuer` must be an `https:` URL (`http:` outside production) without credentials, a query, or a
fragment: `createOidcVerifier` throws otherwise, and for an `http:` issuer when its `nodeEnv` option
(`NODE_ENV` by default) is `production`, since the signing keys would be fetched without TLS. With a
`logger`, the verifier logs failures to get or use the provider's keys (an unreachable or broken
discovery or JWKS endpoint) at `warn`, and rejected tokens at `debug`; tokens themselves are never
logged.

The verifier returns the token's claims (`TokenClaims`) to accept it, and the handlers of the
protected routes read them as `request.tokenClaims`; with `createOidcVerifier`, they are the JWT
payload (`sub`, `scope`, and the provider's own claims, such as Keycloak's `realm_access`).
`request.tokenClaims` is `undefined` on public routes.

You can supply any custom `verifyToken` function instead of `createOidcVerifier`: it receives the
bearer token and returns the claims to allow the request, or `undefined` to reject it with `401`.
Any other value, `true` included, rejects the request too:

```ts
const verifyToken: TokenVerifier = async (token) =>
    token === "my-static-token" ? { sub: "static-client" } : undefined
const fastify = createServer({ logger, locals, verifyToken, authPaths: ["/api/*"], plugins, routes })
```

## Getting Started

```shell
# Install dependencies
npm install

# Run the server (see Configuration below)
npm start

# Type-check
npm run typecheck

# Build (compile to JavaScript)
npm run build

# Run the tests
npm test

# Run the tests with coverage (fails below 100% line, branch and function coverage)
npm run test:coverage
# The same, also writing LCOV output to coverage/lcov.info
npm run test:coverage:lcov

# Check the built package exports and the type-tests/ consumer fixtures
npm run check:exports

# Copy Bootstrap's CSS from the bootstrap dev dependency to src/public/vendor/
npm run vendor

# Lint and format
npm run lint
npm run lint:fix

# Generate documentation
npm run doc
```

### Gitleaks pre-commit hook

Install Gitleaks and ensure it is on the Git client's `PATH`. After cloning, review the tracked hook
and enable it from the repository root:

```bash
git config --local core.hooksPath .githooks
```

If the clone already has hooks or a hook manager, integrate `.githooks/pre-commit` with the existing
setup instead of changing `core.hooksPath`. The hook scans staged changes only and blocks commits on
findings or scan errors.

## Configuration

`npm start` and the container image read these environment variables, listed in `.env.example`
(`npm start` also loads `.env.local` when it exists):

| Variable        | Default                                        | Description                                                                                                                                                                                    |
| --------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `HOST`          | `localhost` (`0.0.0.0` in the container image) | Bind address; an empty value means `localhost`. Leave it out of a container's env file (see [Container image](#container-image))                                                               |
| `PORT`          | `8888`                                         | Port the server listens on, an integer from 1 to 65535                                                                                                                                         |
| `TRUST_PROXY`   | `false`                                        | `true`/`false` (lowercase), or a comma-separated allowlist of IP addresses and CIDR ranges; see note below                                                                                     |
| `ENABLE_DOCS`   | unset                                          | `true`/`false` (lowercase) to force Swagger UI (`/docs`) on/off; see note below                                                                                                                |
| `NODE_ENV`      | unset (`production` in the container image)    | `production` turns the docs off by default and hides the runtime paths of the home page, and keeps `upgrade-insecure-requests` in the CSP (serve production over HTTPS); reported by `/health` |
| `OIDC_ISSUER`   | unset                                          | Issuer of the OpenID Connect provider, as in the tokens' `iss` claim (`https:`, or `http:` outside production); see note below                                                                 |
| `OIDC_AUDIENCE` | unset                                          | Identifier of this API at the provider, verified as the tokens' `aud` claim                                                                                                                    |
| `AUTH_PATHS`    | unset                                          | Comma-separated `authPaths` entries: route URLs (`/health`) and prefixes ending in `*` (`/api/*`) that require a bearer token                                                                  |

Node.js itself reads `NODE_OPTIONS`, e.g. `NODE_OPTIONS=--max-old-space-size=1024` for a heap limit
of 1 GiB (commented out in `.env.example`). Leave out `--no-warnings`: it hides the deprecation
warnings of Node.js and Fastify, which announce the changes of their next major versions.

Proxy trust is **disabled by default** so `X-Forwarded-For` (and therefore `request.ip`, used in
access logs) cannot be spoofed. Enable `TRUST_PROXY` only behind a trusted reverse proxy, preferably
with an explicit allowlist rather than `true`. The allowlist holds IPv4 and IPv6 addresses
(`192.0.2.1`, `::1`) and CIDR ranges (`10.0.0.0/8`, `2001:db8::/32`), separated by commas. The
server refuses to start for any other value: `true` and `false` in another letter case, an entry
that is not an address in standard notation (`010.0.0.1`, a zone ID such as `fe80::1%eth0`, the
`loopback`/`linklocal`/`uniquelocal` aliases), a netmask (`10.0.0.0/255.0.0.0`), a prefix length of
`0` (use `true`) or beyond the address size, a range with host bits set (`10.0.0.1/8` instead of
`10.0.0.0/8`), an empty entry, and a hop count (e.g. `TRUST_PROXY=1`), which cannot validate the
immediate peer.

`OIDC_ISSUER`, `OIDC_AUDIENCE`, and `AUTH_PATHS` turn on bearer-token authentication together:
`OIDC_ISSUER=https://auth.example.com/realms/my-realm`, `OIDC_AUDIENCE=my-api`, and
`AUTH_PATHS=/api/*,/health` protect `/api/` and `/health` with the tokens of that provider (see
[Authentication](#authentication)). Protecting `/health` breaks the
[container health check](#container-health-check), which expects a `2xx`.

The server also refuses to start when `TRUST_PROXY` is invalid (see above), when `PORT` is not an
integer from 1 to 65535 or `CONTAINER_EXPOSE_PORT` (its name before 1.0.0) is set, when
`ENABLE_DOCS` is neither `true` nor `false` (lowercase), when only some of `OIDC_ISSUER`,
`OIDC_AUDIENCE`, and `AUTH_PATHS` are set, and when an `AUTH_PATHS` entry or `OIDC_ISSUER` is
invalid (see [Authentication](#authentication)).

Swagger UI (`/docs`) and the OpenAPI document publish the full endpoint map without authentication,
so they are **disabled by default when `NODE_ENV=production`** and enabled otherwise. Set
`ENABLE_DOCS=true` to force them on (e.g. for a protected staging environment) or
`ENABLE_DOCS=false` to force them off. When calling `defaultPlugins` directly, pass the equivalent
`docs` option. `defaultPlugins` and `defaultRoutes` take the environment as their `nodeEnv` option,
which defaults to `NODE_ENV` (trimmed, `development` when unset or empty) when they are called; the
bundled server passes the `NODE_ENV` it read to both.

To read the same variables in a server of your own, call `readConfig(env)`: it returns them as an
`AppConfig` and throws for the invalid values above. It does not check the issuer or the
`AUTH_PATHS` entries, which `createOidcVerifier()` and `createServer()` do. This is what the bundled
server does, with your own `package.json` in the `locals`:

```ts
import { env } from "node:process"
import {
    createOidcVerifier,
    createServer,
    defaultPlugins,
    defaultRoutes,
    readConfig,
} from "@darthcav/ts-http-server"

// Inside the launcher of the Usage example. readConfig() throws for an
// invalid value, so the server fails closed at startup.
const { host, port, nodeEnv, docs, trustProxy, auth } = readConfig(env)
const locals = { pkg }

fastify = createServer({
    logger,
    locals,
    plugins: defaultPlugins({ locals, nodeEnv, ...(docs === undefined ? {} : { docs }) }),
    routes: defaultRoutes({ nodeEnv }),
    ...(auth && {
        verifyToken: createOidcVerifier({
            issuer: auth.issuer,
            audience: auth.audience,
            nodeEnv,
            logger,
        }),
        authPaths: auth.authPaths,
    }),
    ...(trustProxy === undefined ? {} : { fastifyOptions: { trustProxy } }),
})
await fastify.listen({ host, port })
```

## Project Structure

```text
src/
  index.ts          # Library entry point
  start.ts          # Application entry point
  app.ts            # Server options of the application, used by start.ts
  config.ts         # Environment variable parser (readConfig), used by start.ts
  server.ts         # createServer (returns the FastifyInstance, not listening)
  types.ts          # Types shared by several modules
  auth/             # OpenID Connect token verifier
  defaults/         # Default Fastify options, plugins, routes, and error handler
  handlers/         # Reusable route handlers (e.g. createMethodNotAllowedHandler)
  hooks/            # Fastify hooks (logRequest, logResponse, auth)
  utils/            # Helper functions (definePlugin, log-text escaping, header quoting, …)
  public/           # Static files (favicon.ico, js/, vendor/ with Bootstrap's CSS)
  views/            # EJS views (layout.ejs, index.ejs, _error.ejs, partials/) and their README.md
  __tests__/        # Test files
type-tests/         # Consumer type fixtures, compiled against dist/ by check:exports
scripts/            # check-exports.ts (run by check:exports) and fs-utils.ts (rm, mkdir for scripts)
Containerfile       # Container image, for Docker and Podman (see Container image)
.githooks/          # Gitleaks pre-commit hook (see Getting Started)
dist/               # Compiled output (generated)
public/             # Documentation output (generated)
```

## Container image

The `Containerfile` builds the image with Docker or Podman. The examples use `podman`; `docker`
takes the same commands and options, except that `docker build` needs `-f Containerfile`.

### Build

```shell
podman build -t ts-http-server .
docker build -f Containerfile -t ts-http-server .
```

`podman build` finds the `Containerfile` by itself; `docker build` looks for a `Dockerfile` unless
`-f` names the file. Podman reads `.containerignore`; Docker reads only `.dockerignore`, which the
project doesn't have, and builds the same image without it, since the `Containerfile` copies only
the files it names and removes the tests. Podman builds the image in the OCI format, its default,
and Docker in its own format; CI builds it with both. The image installs only the production
dependencies and runs `src/start.ts` directly. On `podman stop` or `docker stop` (`SIGTERM`), the
server closes and the container exits right away.

Available build arguments:

| Argument      | Default     | Description                                                                                     |
| ------------- | ----------- | ----------------------------------------------------------------------------------------------- |
| `BUILD_IMAGE` | `node-base` | Base image for both stages; `node-base` is `docker.io/library/node:26-alpine`, pinned by digest |
| `APP_USER`    | `node`      | OS user owning the app folder (`/home/<APP_USER>/app`) and running the process                  |
| `APP_GROUP`   | `node`      | OS group owning the app folder                                                                  |
| `PORT`        | `8888`      | Port exposed by the container                                                                   |

```shell
podman build \
  --build-arg APP_USER=1001 \
  --build-arg APP_GROUP=1001 \
  --build-arg PORT=9000 \
  -t ts-http-server .
```

### Run

```shell
podman run --rm -p 8888:8888 ts-http-server
```

The container reads the environment variables described under [Configuration](#configuration). The
image sets `NODE_ENV=production`, so `/docs` is off and the home page leaves out the runtime paths;
add `-e ENABLE_DOCS=true` to serve the docs, or `-e NODE_ENV=development` for the development
defaults.

The image also sets `HOST=0.0.0.0`, since only the ports published with `-p` are reachable from
outside the container. An env file copied from `.env.example` sets `HOST=localhost`, which makes the
server unreachable from outside the container: leave `HOST` out of it, or set it to `0.0.0.0`.

### Published images

CI publishes the image to GHCR as `ghcr.io/darthcav/ts-http-server`, built with Podman:

| Tag        | Published by                         | Image                                                     |
| ---------- | ------------------------------------ | --------------------------------------------------------- |
| `latest`   | a release (a `vX.Y.Z` tag on `main`) | the highest stable release                                |
| `X.Y.Z`    | the release of that version          | that release                                              |
| `X.Y`, `X` | a release                            | the highest stable release of that minor or major version |
| `dev`      | every push to `dev` whose CI passes  | the current `dev` branch, unreleased: for testing only    |

Release images carry build provenance and SBOM attestations; the `dev` image has none.

### Container health check

The image has no health check of its own: the OCI image format has no field for one (Podman drops a
`HEALTHCHECK` instruction when it builds an OCI image), so define it where the container runs, the
same way for Docker and Podman. The image has no `curl` or `wget`; Node's `fetch` requests
`/health`, which answers `503` when a health check fails:

```shell
podman run --rm -p 8888:8888 \
  --health-cmd "node -e \"fetch('http://localhost:' + process.env.PORT + '/health').then((res) => process.exit(res.ok ? 0 : 1), () => process.exit(1))\"" \
  --health-interval 30s --health-timeout 10s --health-start-period 10s --health-retries 3 \
  ts-http-server
```

`podman ps` or `docker ps` then shows the container as `healthy`, or `unhealthy` when the server
stops answering or a health check fails. Each check appears in the access log. The command requests
`localhost`, so it needs a `HOST` that includes the loopback interface (`0.0.0.0`, `::`, or
`localhost`), and the port the server listens on (`PORT`). Podman schedules the check with systemd
timers; on a host without systemd, run it with `podman healthcheck run <container>`. The
[Quadlet](#quadlet) unit below sets the same check, and CI runs this command against every build of
the image, with Docker and Podman. Orchestrators such as Kubernetes use their own probes: point an
HTTP probe at `/health`.

### Quadlet

To run the published image as a systemd service with Podman, save this unit as
`~/.config/containers/systemd/ts-http-server.container` (rootless) or
`/etc/containers/systemd/ts-http-server.container` (rootful):

```ini
[Unit]
Description=ts-http-server

[Container]
Image=ghcr.io/darthcav/ts-http-server:latest
ContainerName=ts-http-server
# Relative to this unit's folder. Leave HOST out of it, or set it to 0.0.0.0.
EnvironmentFile=ts-http-server.env
PublishPort=8888:8888
# The health check (see "Container health check"); the image has none of its own.
HealthCmd=node -e "fetch('http://localhost:' + process.env.PORT + '/health').then((res) => process.exit(res.ok ? 0 : 1), () => process.exit(1))"
HealthInterval=30s
HealthTimeout=10s
HealthStartPeriod=10s
HealthRetries=3
# Override the running user at runtime (must match APP_USER/APP_GROUP used at build time,
# or a valid UID:GID on the host). Defaults to the image's built-in node:node.
# User=1001
# Group=1001

[Service]
Restart=always

[Install]
WantedBy=default.target
```

Create `ts-http-server.env` next to the unit (from the variables under
[Configuration](#configuration); the `HOST` caveat above applies), then load and start the service:

```shell
systemctl --user daemon-reload
systemctl --user start ts-http-server
```

Drop `--user` for a rootful unit; a rootless one starts at boot only with
`loginctl enable-linger <user>`. The unit logs to the journal
(`journalctl --user -u ts-http-server`).

> **Note:** `APP_USER`/`APP_GROUP` are baked in at build time via `COPY --chown` and `USER`. To
> override the running user at runtime use the `User=`/`Group=` keys of the unit (or
> `podman run --user` or `docker run --user`), **not** the environment.

## Contributing

Work on a `feature/…` or `fix/…` branch and open the pull request against `dev`; `main` only moves
with a release. [`AGENTS.md`](AGENTS.md) holds the project conventions for people and coding agents
alike: the architecture, the rules each module must keep, the checks to run before a commit (lint,
typecheck, coverage, docs, and the package exports), and the release process.
[Getting Started](#getting-started) lists the commands, and [Project Structure](#project-structure)
the modules.

## License

[Apache-2.0](LICENSE)

[node-version]: https://img.shields.io/badge/node-%3E%3D26-orange.svg?style=flat-square
[node-url]: https://nodejs.org
[npm-image]: https://img.shields.io/npm/v/@darthcav/ts-http-server.svg?style=flat-square
[npm-url]: https://www.npmjs.com/package/@darthcav/ts-http-server
[ci-badge]: https://github.com/darthcav/ts-http-server/actions/workflows/tests.yml/badge.svg
[coverage-badge]:
    https://codecov.io/github/darthcav/ts-http-server/branch/dev/graph/badge.svg?token=K8Q4T4N9SG
[coverage-url]: https://codecov.io/github/darthcav/ts-http-server
[pages-url]: https://darthcav.github.io/ts-http-server/
