# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.2] - 2026-12-18

Maintenance release: the documentation site on GitHub Pages serves its favicon. The npm package and
the container image are unchanged from 1.0.1 apart from their version.

### Fixed

- The documentation site on GitHub Pages serves `favicon.ico`, which browsers request from the site
  root and got a `404` for

## [1.0.1] - 2026-12-18

Maintenance release: `publish.yml` now creates the GitHub release of each version. The npm package
and the container image are unchanged from 1.0.0 apart from their version.

### Added

- `publish.yml` creates the GitHub release of a `v*` tag once the npm package and the container
  image are published, with the dated `CHANGELOG.md` section of the version as its notes. It is
  marked Latest only when the release takes npm's `latest` dist-tag, and as a prerelease when it
  takes `next`; a release that already exists is left unchanged

## [1.0.0] - 2026-12-18

The first stable release. `launcher` is replaced by `createServer`, which does not listen;
authentication works with any OpenID Connect provider; the OpenAPI document is built from the route
schemas; the views load Bootstrap from the package instead of a CDN; and the container image is
built with Docker or Podman and published with Podman. It also brings the fixes of a full code
review (security, simplification, tests, and types). Several public types, options, and environment
variables change incompatibly: read **Breaking changes** before upgrading.

### Breaking changes

- `CONTAINER_EXPOSE_PORT` is renamed `PORT`, both the environment variable and the build argument of
  the `Containerfile`, now that `readConfig()` is public: the name is no longer tied to the
  container. The server refuses to start while `CONTAINER_EXPOSE_PORT` is set, instead of listening
  on `8888` against a stale setting; rename it in env files and Quadlet units, and
  `--build-arg CONTAINER_EXPOSE_PORT` to `--build-arg PORT`
- `defaultPlugins()` throws a `TypeError` for an empty `baseDir`, which used to select the package's
  own views and static files: an empty value is most likely a setting that was not filled in. Leave
  `baseDir` out for the default
- `createServer()` registers `@fastify/accepts` itself, before the `plugins`, so `request.accepts()`
  is always available. `defaultPlugins()` no longer includes it, and `createServer()` throws for
  `plugins` that list it: remove the entry
- `launcher()` is replaced by `createServer()`, which creates the Fastify instance without
  listening: call `await fastify.listen({ host, port })` yourself, as `src/start.ts` and the README
  example do (or `await fastify.ready()` and `fastify.inject()` in tests). The `done` option and
  `locals.host` and `locals.port` are removed, with their `localhost` and `8888` defaults. A listen
  failure (e.g. `EADDRINUSE`) rejects the promise of `listen`; the process no longer exits on its
  own, so reject the `main()` launcher with it to shut down and exit with status `1`. Pass a host
  that is not empty: Node listens on every interface for an empty one. `LauncherOptions` and
  `LauncherLocals` are renamed `ServerOptions` and `ServerLocals`
- The OpenAPI document is built by `@fastify/swagger` in dynamic mode from the route schemas,
  instead of `src/openapi/api.yaml`: a custom `openapi/api.yaml` under `baseDir` is no longer read,
  and the routes you add appear in the document (`schema: { hide: true }` leaves one out).
  `src/openapi/` is removed from the package, and `yaml` is no longer a runtime dependency
- The default routes serialize their responses with their schemas, so a `/health` check result keeps
  only the `HealthCheckResult` fields
- `DefaultPluginsOptions.baseDir` no longer accepts `null`: omit it for the package's own `src/`
- `HealthCheckResult` no longer has a `time` field: the `/health` handler always set it, replacing
  the value a check returned. The `/health` report still stamps every check result with `time`
- `ServerLocals` is an interface without an index signature: a key it does not declare no longer
  compiles. Declare your own locals by declaration merging
  (`declare module "@darthcav/ts-http-server" { interface ServerLocals { … } }`), as the README
  shows. `FastifyInstance.locals` is `readonly`
- `ServerLocals` holds application data only (`pkg` and your own locals): the server settings move
  out of it. `locals.maxConnections` becomes the `maxConnections` option of `createServer()`, and
  `locals.authPaths` and `locals.authRealm` are removed (see below)
- Protected routes are chosen by route instead of by request-time path globs: the `authPaths` option
  of `createServer()` lists route URLs (`/health`) and prefixes ending in `*` (`/api/*`, which also
  covers `/api`, the URL of the `/` route of a plugin with that prefix), compared with the URLs of
  the routes, plugin routes included, once, when they are added (in any letter case when the
  router's `caseSensitive` option is `false`); or a route sets `config: { auth: true }` itself
  (typed by a `FastifyContextConfig` augmentation). The `HEAD` route that Fastify adds for a
  protected `GET` route is protected too. `authPaths` has no globs: `/api/**` becomes `/api/*`, and
  brace lists become separate entries. An entry that does not start with `/`, holds `*` before its
  end, or matches no route stops the server. `locals.authPaths` is removed, and `picomatch` is no
  longer a dependency
- The token verifier is the `verifyToken` option of `createServer()`, which the auth hook calls
  directly: the `verifyToken` decorator and its `FastifyInstance` augmentation are removed. Without
  `verifyToken`, a protected route makes `ready()` and `listen()` reject, instead of answering `401`
  to every request, so a protected route is never served without a check.
  `createAuthPreHandler(authPaths, realm)` is renamed `createAuthHook(verifyToken)`, after what it
  does rather than the hook it was once registered as
- A `TokenVerifier` receives the bearer token instead of the `Authorization` header: the auth hook
  reads it (the `Bearer` scheme in any letter case) and answers a request without one with `401`
  without calling the verifier. The verifier returns the token's claims (`TokenClaims`) to accept
  it, or `undefined` to reject it, instead of `true` or `false`. The auth hook stores the claims as
  `request.tokenClaims` (`undefined` on unprotected routes; `createServer()` decorates the requests
  with it), so handlers know who called. `createOidcVerifier()` returns the JWT payload. A
  JavaScript verifier that still returns `true` now rejects every request: the hook accepts only an
  object
- The `401` challenge has no realm (`locals.authRealm` is removed): `WWW-Authenticate: Bearer`
  without a bearer token, `Bearer error="invalid_token"` when the token was rejected (RFC 6750)
- `createKeycloakVerifier(config)` is replaced by
  `createOidcVerifier({ issuer, audience, nodeEnv?, logger? })`, which works with any OpenID Connect
  provider (Keycloak, Auth0, Microsoft Entra ID, Okta, …). `KeycloakAuthConfig`
  (`{ url, realm, clientId }`) is removed: `issuer` is the issuer as in the `iss` claim of the
  tokens, for Keycloak the realm URL (`https://auth.example.com/realms/my-realm`, with any `/auth`
  path), and `audience` the identifier of the API, for Keycloak the client ID (with an audience
  mapper). The keys are found through the provider's discovery document
  (`<issuer>/.well-known/openid-configuration`), which must name the same issuer. It throws for an
  issuer that is not an `http:` or `https:` URL or holds credentials, a query, or a fragment, and
  for an `http:` issuer when `nodeEnv` (`NODE_ENV` by default) is `production`: the signing keys
  would be fetched without TLS, so whoever can change that traffic could sign tokens of their own
- The bundled server (`npm start` and the container image) reads `OIDC_ISSUER`, `OIDC_AUDIENCE`, and
  `AUTH_PATHS` instead of `KEYCLOAK_URL`, `KEYCLOAK_REALM`, `KEYCLOAK_CLIENT_ID`, and
  `API_AUTH_PATHS`: `OIDC_ISSUER` is `<KEYCLOAK_URL>/realms/<KEYCLOAK_REALM>` for Keycloak,
  `OIDC_AUDIENCE` the client ID (with an audience mapper), and `AUTH_PATHS` the `authPaths` entries
  (`/api/*,/health`). It refuses to start when only some of the three are set, where it logged a
  warning
- The logging hooks are renamed after what they do: `preHandler` becomes `logRequest` and
  `onResponse` becomes `logResponse`. `createServer()` registers `logRequest` as an `onRequest`
  hook, before the auth hook, so the requests that the auth hook rejects or that match no route are
  logged too; it was a `preHandler` hook. `logRequest` takes the request only. The Chromium DevTools
  probe moved from it to `defaultRoutes()`, so a server without the default routes answers it with a
  `404`
- The `FSTPlugin` type is renamed `PluginEntry`; its shape is unchanged
- The `opts` option of `createServer()` is renamed `fastifyOptions`, so it is not mistaken for the
  options of a plugin (`PluginEntry.opts`)
- The OpenAPI document takes its `info.title` and `info.description` from `locals.pkg` (`name` and
  `description`) instead of the fixed "Basic API" and "Reference implementation of the HTTP
  server."; without a `name`, the title is `API`, and without a `description`, the document has none
- `ENABLE_DOCS` accepts only `true` and `false` (lowercase); the bundled server refuses to start for
  any other value, which was ignored, so the docs stayed on or off against the setting
- `TRUST_PROXY` accepts only `true`, `false` (lowercase), and comma-separated IPv4/IPv6 addresses
  and CIDR ranges in standard notation; the bundled server refuses to start for anything else. A hop
  count (e.g. `1`), which was logged as a warning and left proxy trust disabled, now stops the
  server too, as do the `loopback`, `linklocal` and `uniquelocal` aliases and netmask notation
  (`10.0.0.0/255.0.0.0`) that Fastify accepted: list the ranges instead (`127.0.0.0/8,::1`,
  `10.0.0.0/8`)
- The container image is published with Podman instead of Docker, in the OCI format. `Dockerfile` is
  renamed `Containerfile`, which Docker and Podman both build, and `.dockerignore`
  `.containerignore`, which only Podman reads: a build that names the file
  (`docker build -f Dockerfile`) or a tool that looks for `Dockerfile` must use `Containerfile`
  (`docker build -f Containerfile .`)

### Security

- The auth hook is an `onRequest` hook instead of a `preHandler` hook, so the body of an
  unauthenticated request is never parsed, decompressed, or validated (such a request with an
  invalid body got `400` instead of `401`)
- `@fastify/compress` decompresses request bodies only on the routes that set `decompress: {}`, and
  only `gzip` and `deflate`: a few hundred bytes sent to the unauthenticated CORS preflight route
  were inflated to hundreds of MiB, past `bodyLimit`. Response compression is unchanged
- `createServer()` registers the `routes` after the `plugins`, so `onRoute`-based controls (a
  per-route `helmet` option, rate limiting, per-route `compress`/`decompress`) apply to them; they
  were silently skipped
- Log injection (CWE-117): client and error text (URL, request ID, `Referer`, `User-Agent`, error
  messages and stacks) is escaped in the access log and the logs of `defaultErrorHandler`. A line
  break could forge log records, and LogTape read `{`, `}` and `%` as template and printf syntax.
  Control characters are now shown as escapes, `{`, `}` and `%` are logged literally, and a
  `request.ip` that is not a valid IP address is logged as `-`
- The access log no longer stores query strings, which often carry tokens or personal data: a
  non-empty query is shown as `?…`, and `Referer` is logged as the origin and path of its URL
- `/health` no longer returns the error message of a check that throws (driver errors such as
  `connect ECONNREFUSED 10.20.30.40:6379` reached anonymous clients): the check is reported with the
  `output` `Check failed`, and its error is logged. A check that returns
  `{ status: "fail", output }` keeps its own text
- `/health` no longer waits for a hanging check: each check has
  `DefaultRoutesOptions.healthCheckTimeout` milliseconds (default `5000`), then is reported as
  `fail` with the `output` `Check timed out`. `defaultRoutes()` throws a `RangeError` for a timeout
  that is not an integer from 1 to 2147483647
- `defaultErrorHandler` never exposes internal error text: an error page that fails to render is
  logged and answered in plain text (Fastify's fallback sent the EJS error, with absolute paths and
  template source), Boom 500 errors keep Boom's generic message, and a thrown value that is not an
  `Error` answers `500` instead of the handler's own `TypeError` message. The headers of Boom errors
  (`WWW-Authenticate`, `Allow`, `Retry-After`) are now sent
- The token verifier accepts access tokens only: tokens need `exp` and `iat`, and are refused when
  typed as another kind of token (a JWT header `typ` other than `at+jwt` or `JWT`, or a `typ` claim
  other than `Bearer`, as Keycloak's ID tokens have). `HS*` and `none` stay refused
- `createOidcVerifier()` allows 5 seconds of clock skew on `exp`, `iat` and `nbf`, and takes an
  optional `logger`: failures to get or use the provider's keys are logged at `warn`, so a provider
  outage is no longer silent, and rejected tokens at `debug`, without the token. After such a
  failure it does not ask the provider again for 10 seconds, and verifies with its cached keys
- The `WWW-Authenticate` challenge has no realm, which `locals.authRealm` wrote into the header
  unquoted (a realm such as `a", error="x` changed the challenge)
- The OpenAPI document has no document-level `security` requirement: only the operations of the
  protected routes carry the `bearerAuth` requirement and a `401` response
- `defaultFastifyOptions()` sets `requestTimeout` to 120 seconds: Fastify's `0` turned off Node's
  limit, so a client that never finished its request kept the connection, and `fastify.close()`,
  waiting forever. Such requests now get `408 Request Timeout`
- `createServer()` caps the concurrent connections at `maxConnections` (default `10000`), so idle
  sockets cannot use up the file descriptors; it throws a `RangeError` for a value that is neither
  an integer from 1 nor `Infinity`. `/health` answers without its `memory` figures when
  `process.memoryUsage()` fails
- The bundled server fails closed on bad configuration: an empty `HOST` binds `localhost` instead of
  every interface, and a `PORT` that is not an integer from 1 to 65535, an invalid `TRUST_PROXY`, or
  an `ENABLE_DOCS` other than `true` or `false` stops it, where such values were ignored, replaced,
  or failed inside Fastify
- The container image sets `NODE_ENV=production`: a container started as the README showed served
  `/docs`, the OpenAPI document, and the runtime paths of the home page (set `ENABLE_DOCS=true` or
  another `NODE_ENV` to opt back in). Its base image is fully qualified and pinned by digest, and
  the build stage removes `src/__tests__`
- `publish.yml` pushes the container image only after the `npm` environment's approval: a `v*` tag
  push repointed the GHCR image tags without it
- `/health`, `/api/`, and every error response are sent with `Cache-Control: no-store`, so shared
  caches do not store the health report or per-request error pages
- The global CSP allows no CDN and no Google Fonts, and `style-src` is `'self'`, without
  `'unsafe-inline'`: views of a `baseDir` that load from a CDN or use inline styles need the
  matching sources in the `@fastify/helmet` options. `upgrade-insecure-requests` is sent only when
  `NODE_ENV` is `production`, since over plain HTTP it broke the page assets
- Every response carries `Permissions-Policy: camera=(), geolocation=(), microphone=()`, from the
  new `permissions-policy` entry of `defaultPlugins()`
- `@fastify/static` 11 no longer serves dotfiles, so `.env` or `.git/config` left in `src/public/`
  answer `404`; the README shows how to serve them again
- The home page no longer shows the Node.js binary path and the working directory when `NODE_ENV` is
  `production`

### Changed

- `defaultPlugins()` takes the environment as a `nodeEnv` option, as `defaultRoutes()` and
  `createOidcVerifier()` do; they default to `NODE_ENV`, trimmed (`development` when unset or
  empty). `/health` reports the `NODE_ENV` of startup instead of reading it on every request
- `ServerOptions.plugins`, `routes` and `decorators` take any iterable of `[name, value]` pairs (a
  `Map`, a read-only map, or an array), read once when `createServer()` is called; a name given
  twice throws
- `defaultErrorHandler` answers an error that is not a Boom error as a Boom error of its status
  without a message: a `500` says `An internal server error occurred` instead of
  `Internal Server Error`, a status without a reason phrase (e.g. `499`) says `Unknown`, and the
  plain text body is `<error> :: <message>`. Non-Boom 4xx errors are logged at `info`
- A health check's `run` gets an `AbortSignal` that aborts when the check outlives
  `healthCheckTimeout`, so a check that passes it on (e.g. to `fetch`) stops instead of running on
- `PluginEntry` is generic over the plugin's options type, and `definePlugin()` returns the entry
  with the plugin's own options type, so `entry.opts` is typed; the default `any` keeps a
  `Map<string, PluginEntry>` working
- `readConfig()` takes a read-only environment; `createMethodNotAllowedHandler()` takes Fastify's
  `HTTPMethods` and returns a `RouteHandlerMethod`; it and `DefaultRoutesOptions.healthChecks` take
  `readonly` arrays, so `as const` tables can be passed
- Views: redesigned with Bootstrap 5.3.9, whose CSS is vendored in `src/public/vendor/bootstrap/`
  and served at `/vendor/bootstrap/` instead of loaded from jsDelivr. The home page shows the
  package name, version, and description, links to the docs and `/health`, and a runtime card; the
  error page shows the status, message, and path. A navbar button switches between auto, light, and
  dark mode. The pages use the system font instead of Roboto from Google Fonts, and no Bootstrap
  JavaScript
- Views: `layout.ejs` holds the page skeleton, and `defaultPlugins()` makes it the `@fastify/view`
  layout when the views folder has one; `include/header.ejs`, `include/footer.ejs`, and
  `src/public/css/main.css` are removed. The default view context adds the navbar `menu`, and the
  views get `production` and `docs` flags (`src/views/README.md` lists the view data)
- `src/start.ts` shuts down through the `shutdown` option of `main()` from `@darthcav/ts-utils`:
  after a signal the process ends as killed by it (status 130/143) instead of exiting with 0; as PID
  1 in a container, it still exits with 0
- The container image installs only the production dependencies and runs `src/start.ts` directly. It
  sets `HOST=0.0.0.0`, so `podman run -p` works without `-e HOST`, no longer ships `.env.example`,
  and has no `HEALTHCHECK`, which the OCI format cannot hold: the README's Container health check
  section defines the check at run time
- `npm start` loads `.env.local` only when it exists, and `.env.example` is an example for local
  development (`NODE_ENV` empty) that no longer hides the deprecation warnings
- Release tags: npm's `latest` and the image tags `latest`, `<major>.<minor>` and `<major>` move
  only to the highest stable version they cover, so an older release no longer repoints them. An
  older release gets the npm dist-tag `latest-<major>`, and a prerelease `next` and its version tag
  only

### Added

- `definePlugin(plugin, opts)` creates an entry of the `createServer()` `plugins`, checking `opts`
  against the plugin's own options type
- `readConfig(env)` and its `AppConfig` and `AuthConfig` types, so a server of your own reads and
  validates the environment variables of the bundled one
- `createServer()` options `errorHandler` and `notFoundHandler`, used in place of the defaults:
  neither handler can be replaced on the returned instance
- `PackageMetadata`, the type of `ServerLocals.pkg`, with `name`, `version` and `description` typed
  `string` (the default routes and the OpenAPI document leave out one that is not a string), and
  `HealthReport`, the type of the `/health` body
- The published images carry build provenance and SPDX SBOM attestations, and every push to `dev`
  publishes `ghcr.io/darthcav/ts-http-server:dev`

### Fixed

- `defaultPlugins()` and `defaultRoutes()` give each call its own copies of the OpenAPI and route
  schemas: a caller that changed one changed the document and the response schemas of every server
  in the process
- `defaultPlugins()` from the built package looked for its views and static files in `dist/`, so the
  README usage example failed with `ENOENT` outside production; it now uses the package's own
  `src/`. The published `dist/` no longer contains the compiled tests
- `defaultErrorHandler`: Fastify's own client errors (an invalid JSON body, an unsupported content
  type) answered `500`; they keep their 4xx status. It also answered every error with
  `request.accepts is not a function` when the plugins left out `@fastify/accepts`, which
  `createServer()` now always registers
- `/health` answered `500` for a check named after an `Object.prototype` member (`constructor`,
  `toString`), and lost one named `__proto__`. It now validates what each check resolves to: a value
  that is not a valid check result (a string, `null`, an unknown `status`) is reported as `fail`
  with the `output` `Invalid check result`, instead of a `500` or a `pass`
- `logResponse` logs the response size only for a valid `Content-Length`; a malformed one logged
  `NaN` or a made-up size, and now logs `-`
- `cors` options and `fastifyOptions` set to `undefined` (by a JavaScript caller, or one without
  `exactOptionalPropertyTypes`) no longer erase the defaults: `cors: { origin: undefined }` made
  every request answer `500`, and `{ requestTimeout: undefined }` turned the timeout off
- `defaultFastifyOptions` uses `logController` instead of Fastify's deprecated
  `disableRequestLogging` (`FSTDEP023`), and `defaultPlugins` drops plugin options that no longer
  exist; each plugin's options are now checked against its own options type
- OpenAPI document: the `Error` schema describes Boom's `{ statusCode, error, message }` instead of
  `{ code, message }`, `info.version` follows `locals.pkg.version` instead of `0.6.0`, the `/health`
  check results list `time` as required, and the `OPTIONS` 405 responses are listed
- `OPTIONS /api/` answers `405` like `OPTIONS /` and `OPTIONS /health`, instead of `404`, and
  `GET /api/` no longer says `undefined` without `locals.pkg.name`
- The Chromium DevTools probe gets its empty `204` also with a query string; it is a hidden route of
  `defaultRoutes()` instead of a check in the logging hook
- Views: the error page's Home link pointed to `/index.html`, a 404; the navbar used Bootstrap 4
  attributes, so its toggle did nothing; the home page linked to `/docs/` with the docs off; the
  home page table ran off small screens; and the page heading failed the WCAG contrast minimum
- `src/public/README.md` is no longer served at `/README.md`, and `favicon.ico` moved to
  `src/public/`, where browsers look for it

### Documentation

- `README.md`: new Configuration, Authentication, and Customizing the server sections; the Docker
  section becomes a Container image section for Docker and Podman, with the published image tags,
  the run-time health check, and a Podman Quadlet unit instead of the Docker Compose example;
  `/health` documents its runtime details and how to protect them
- `AGENTS.md` holds the agent instructions; `CLAUDE.md` and `.github/copilot-instructions.md` point
  to it

### Dependencies

- `@darthcav/ts-utils` 0.12.3 → 1.0.3
- `@fastify/compress` 9.3.0 → 9.3.1
- `@fastify/cors` 11.4.1 → 11.4.3
- `@fastify/static` 10.1.10 → 11.0.0
- `@fastify/swagger` 9.9.3 → 9.9.5
- `@fastify/swagger-ui` 6.1.3 → 6.1.5
- `@logtape/fastify` 2.4.2 → 2.4.3
- `@logtape/logtape` 2.4.2 → 2.4.3
- `jose` 6.2.17 → 6.2.18
- `@biomejs/biome` 2.6.7 → 2.6.9
- `@types/node` 26.6.6 → 26.6.11
- `typescript` 6.0.3 added as a dev dependency (previously only a peer dependency of `typedoc`)
- `bootstrap` 5.3.9 added as a dev dependency (vendored; previously loaded from jsDelivr)
- `asserttt`, `shx`, `picomatch` and `@types/picomatch` removed
- `fastify-plugin` 6.0.1 added as a dependency (already installed through the `@fastify/*` plugins)
- `minimatch` 11.0.9 → 11.0.10 in the lockfile (a dependency of `glob`, through `@fastify/static`):
  fixes GHSA-3924-r96c-gp9w, which affected the container image

## [0.9.4] - 2026-11-12

Maintenance release: migration to the `@darthcav/ts-utils` `MainOptions`-based `main` API, a Biome
YAML formatting fix, and dependency updates; no changes to the public API.

### Changed

- `src/start.ts`: migrated to the `@darthcav/ts-utils` 0.11.0 `main` API, which replaced the
  positional parameters with a `MainOptions` object. The launcher is now passed as
  `{ launcher, defaultInterruptionHandler: false }`. Disabling the default `SIGINT`/`SIGTERM`
  handler stops it from exiting the process while `start.ts` is still closing the Fastify server.
  Before this change, both handlers ran on every signal. The positional call failed to compile
  (`TS2559`) and throws a `TypeError` at runtime against 0.11.0
- `src/start.ts`: a graceful shutdown on `SIGINT`/`SIGTERM` is now logged at `info` instead of
  `error` level, matching ts-utils 0.11.0
- `README.md`: the usage example follows the new `main(name, logger, options)` signature

### Fixed

- `biome.json`: Biome 2.6.7 now formats YAML, and the global 4-space indentation and bracket spacing
  made `npm run lint` fail on the OpenAPI specs in `src/openapi/`. YAML is now formatted with
  2-space indentation and no bracket spacing, and `src/openapi/schemas/Error.yaml` is normalized to
  `[message]`

### Tests

- The hand-rolled no-op loggers (cast with `as unknown as Logger`) in `csp`,
  `defaultFastifyOptions`, `defaultRoutes`, `launcher`, `launcher.decorators`, and `swaggerUi` tests
  are replaced by `getDummyLogger()` from `@darthcav/ts-utils`. Since 0.11.0 it returns a fully
  typed `Logger` synchronously, so the casts are no longer needed

### Documentation

- `CLAUDE.md`: corrected the CI/CD section — `publish.yml` and `docker-publish.yml` are triggered
  automatically by pushing a `v*` tag, not manually as previously documented. Also documented that
  `v*` tags must be pushed in ascending version order, since `docker/metadata-action`'s moving tags
  (`latest`, `{{major}}.{{minor}}`, `{{major}}`) are repointed by whichever run finishes last
- `README.md`: version badge updated to 0.9.4

### Dependencies

- `@darthcav/ts-utils` 0.10.10 → 0.12.3
- `@fastify/accepts` 5.0.4 → 5.0.7
- `@fastify/compress` 9.2.0 → 9.3.0
- `@fastify/cors` 11.3.0 → 11.4.1
- `@fastify/etag` 6.2.0 → 6.2.2
- `@fastify/helmet` 13.1.1 → 13.2.0
- `@fastify/static` 10.1.3 → 10.1.10
- `@fastify/swagger` 9.8.1 → 9.9.3
- `@fastify/swagger-ui` 6.1.1 → 6.1.3
- `@fastify/view` 12.0.0 → 12.0.1
- `@logtape/fastify` 2.3.2 → 2.4.2
- `@logtape/logtape` 2.3.2 → 2.4.2
- `ejs` 6.0.1 → 7.0.2
- `fastify` 5.12.1 → 5.12.8
- `jose` 6.2.10 → 6.2.17
- `yaml` 2.9.0 → 2.9.1
- `@biomejs/biome` 2.5.11 → 2.6.7
- `@types/node` 26.4.0 → 26.6.6
- `prettier` 3.9.6 → 3.10.1

## [0.9.3] - 2026-09-01

Maintenance release: `TRUST_PROXY` no longer accepts a hop count (following Fastify 5.12.1) and
dependency updates; no other changes to the public API.

### Changed

- `src/start.ts`: `TRUST_PROXY` no longer accepts a proxy hop count. Fastify 5.12.1 dropped `number`
  from its `trustProxy` option type because a hop count cannot validate the immediate peer, and
  fails closed on numeric values. A numeric `TRUST_PROXY` is now logged as a warning and leaves
  proxy trust disabled; use `true` or an IP/CIDR allowlist instead. Fixes a `TS2379` build error
  under `exactOptionalPropertyTypes`

### Refactored

- `src/config.ts`: new internal module exporting `readConfig(env)` — the environment-variable
  parsing (`API_AUTH_PATHS`, `KEYCLOAK_URL`/`KEYCLOAK_REALM`/`KEYCLOAK_CLIENT_ID`, `TRUST_PROXY`,
  `ENABLE_DOCS`, `HOST`, `CONTAINER_EXPOSE_PORT`) lifted out of `src/start.ts`. It is pure: it takes
  the environment as an argument instead of reading `process.env`, and reports rejected values
  through a returned `warnings` array instead of logging, which makes it unit-testable. `start.ts`
  binds a listening server at import time, so none of this logic was reachable from `node:test`
  before. Behaviour is unchanged — `authRealm` is still derived from `KEYCLOAK_REALM` alone, even
  when the other Keycloak variables are absent
- `src/start.ts`: consumes `readConfig(env)` and logs each returned warning as
  `Configuration warning: …`. It is not re-exported from `src/index.ts`, so the public API is
  unchanged

### Tests

- `src/__tests__/config.test.ts`: new suite (27 cases) covering `readConfig` — `TRUST_PROXY`
  (`true`/`false`, unset, whitespace, IP/CIDR allowlists, and the rejected hop counts `0`, `1`, `42`
  with their warning), `ENABLE_DOCS`, `API_AUTH_PATHS` splitting/trimming, the all-or-nothing
  Keycloak config and the independent `authRealm`, the `HOST`/`CONTAINER_EXPOSE_PORT` defaults, and
  the parser's purity. Includes an `asserttt` type-level assertion that `trustProxy` can no longer
  be a `number`. `src/config.ts` is at 100% coverage

### Documentation

- `README.md`: the `TRUST_PROXY` row in the environment-variable table and the proxy-trust note no
  longer mention hop counts, and document that a numeric value is rejected with a warning
- `.github/copilot-instructions.md`: corrected the stale claim that `defaultFastifyOptions` enables
  `trustProxy` — it has defaulted to `false` since 0.9.0, with opt-in via `TRUST_PROXY`; documented
  `src/config.ts` in the architecture overview; corrected the CI description from Node 25 to Node 26
- `CLAUDE.md`: documented `src/config.ts` under "Entrypoints & Runtime Bootstrapping"
- `README.md`: version badge updated to 0.9.3

### Dependencies

- `@fastify/helmet` 13.1.0 → 13.1.1
- `@logtape/fastify` 2.3.1 → 2.3.2
- `@logtape/logtape` 2.3.1 → 2.3.2
- `fastify` 5.12.0 → 5.12.1
- `jose` 6.2.8 → 6.2.10
- `picomatch` 4.0.5 → 4.0.7
- `@biomejs/biome` 2.5.8 → 2.5.11
- `@types/node` 26.2.0 → 26.4.0
- `fast-uri` 3.1.5 → 3.1.6, 4.1.2 → 4.1.3 (transitive)
- `fastq` 1.20.1 → 1.20.3 (transitive)
- `find-my-way` 9.8.0 → 9.9.0 (transitive)
- `markdown-it` 14.3.0 → 14.3.1 (transitive)

## [0.9.2] - 2026-08-15

Maintenance release: `@fastify/static` security hardening, CI automation, and dependency updates; no
functional changes to the public API.

### Security

- The `@fastify/static` copy nested under `@fastify/swagger-ui` no longer resolves to the vulnerable
  9.x line, which received no patch for
  [GHSA-8pvw-jcv7-9cmj](https://github.com/advisories/GHSA-8pvw-jcv7-9cmj) (authorization bypass via
  non-canonical URL paths) or
  [GHSA-83w8-p2f5-377r](https://github.com/advisories/GHSA-83w8-p2f5-377r) (route guard bypass via
  path traversal). `@fastify/swagger-ui` 6.1.1 moved its requirement from `^9.1.2` to `^10.1.0`, so
  the whole tree now dedupes to a single patched `@fastify/static` 10.1.3 and `npm audit` is clean
  again. No `overrides` entry is needed in `package.json`

### Tests

- `src/__tests__/swaggerUi.test.ts`: new suite covering the `/docs` static assets, the OpenAPI JSON
  document, and path-traversal rejection (plain and percent-encoded), guarding the `@fastify/static`
  resolution behind the Swagger UI routes

### CI

- `.github/workflows/sync-dev.yml`: new workflow that runs on every push to `main` and opens (and
  immediately merges) a `main` → `dev` pull request, so `dev` no longer drifts behind after a
  release. Requires the repository setting "Allow GitHub Actions to create and approve pull
  requests" (Settings → Actions → General), which is now enabled
- `.github/dependabot.yml`: npm and GitHub Actions update schedules changed from `weekly` to
  `monthly`

### Documentation

- `CLAUDE.md`: CI/CD section documents `sync-dev.yml` (including the required repository setting)
  and the monthly Dependabot schedule
- `README.md`: version badge updated to 0.9.2

### Dependencies

- `@darthcav/ts-utils` 0.10.8 → 0.10.10
- `@fastify/compress` 9.1.0 → 9.2.0
- `@fastify/static` 10.1.0 → 10.1.3
- `@fastify/swagger-ui` 6.1.0 → 6.1.1
- `@logtape/fastify` 2.2.4 → 2.3.1
- `@logtape/logtape` 2.2.4 → 2.3.1
- `fastify` 5.10.0 → 5.12.0
- `jose` 6.2.3 → 6.2.8
- `@biomejs/biome` 2.5.4 → 2.5.8
- `@types/node` 26.1.1 → 26.2.0
- `prettier` 3.9.5 → 3.9.6
- `@fastify/accept-negotiator` 2.0.1 → 2.1.0 (transitive)
- `@fastify/ajv-compiler` 4.0.5 → 4.0.6 (transitive)
- `@fastify/forwarded` 3.0.1 → 3.0.2 (transitive)
- `@fastify/send` 4.1.0 → 4.1.1 (transitive)
- `brace-expansion` 5.0.7 → 5.0.9 (transitive)
- `fast-uri` 3.1.3 → 3.1.5 (transitive)
- `find-my-way` 9.6.0 → 9.8.0 (transitive)
- `ipaddr.js` 2.4.0 → 2.5.0 (transitive)
- `mdurl` 2.0.0 → 2.1.0 (transitive)
- `minimatch` 10.2.5 → 10.2.6 (transitive)
- `process-warning` 5.0.0 → 5.1.0 (transitive)

## [0.9.1] - 2026-07-18

Maintenance release: dependency and CI updates only; no functional changes.

### Documentation

- `src/hooks/onResponse.ts`: the JSDoc comment no longer `{@link}`s the private `sanitize` helper
  (which is not part of the generated documentation), fixing a TypeDoc warning
- `README.md`: version badge updated to 0.9.1

### Dependencies

- `@darthcav/ts-utils` 0.10.6 → 0.10.8
- `fastify` 5.8.5 → 5.10.0
- `@fastify/compress` 9.0.0 → 9.1.0
- `@fastify/cors` 11.2.0 → 11.3.0
- `@fastify/etag` 6.1.0 → 6.2.0
- `@fastify/helmet` 13.0.2 → 13.1.0
- `@fastify/static` 9.1.3 → 10.1.0
- `@fastify/swagger` 9.7.0 → 9.8.1
- `@fastify/swagger-ui` 6.0.0 → 6.1.0
- `@logtape/fastify` 2.1.5 → 2.2.4
- `@logtape/logtape` 2.1.5 → 2.2.4
- `picomatch` 4.0.4 → 4.0.5
- `@biomejs/biome` 2.5.0 → 2.5.4
- `@types/node` 25.9.3 → 26.1.1
- `prettier` 3.8.4 → 3.9.5
- `typedoc` 0.28.19 → 0.28.20
- `semver` 7.8.4 → 7.8.5 (transitive)

### CI

- `actions/checkout` v6 → v7 (all workflows)
- `actions/setup-node` v6 → v7 (`tests.yml`, `gh-pages.yml`, `publish.yml`)

## [0.9.0] - 2026-06-18

### Security

- `src/auth/keycloak.ts`: the Keycloak JWT verifier now validates the token `aud` (audience) claim
  against `config.clientId` and restricts the accepted signature algorithm to `RS256`, in addition
  to the existing issuer and signature checks. Tokens minted for other clients in the same realm are
  no longer accepted (audience-confusion / privilege-escalation fix).
- `src/defaults/defaultPlugins.ts`: CORS now defaults to `origin: false` (same-origin only) instead
  of `origin: true`, which reflected every request `Origin`. Cross-origin access is opt-in via the
  new `cors` option.
- `src/defaults/defaultErrorHandler.ts`: non-Boom (unexpected) errors no longer leak `error.message`
  to the client. The real error is logged server-side via `request.log.error`, and the response
  carries only the generic HTTP status reason phrase (e.g. `"Internal Server Error"`). Boom errors,
  which have curated client-facing payloads, are unchanged.
- `src/defaults/defaultFastifyOptions.ts`: `trustProxy` now defaults to `false` instead of `true`,
  so `X-Forwarded-For` (and `request.ip`) cannot be spoofed when the server is not behind a trusted
  proxy. `src/start.ts` reads a new `TRUST_PROXY` env var (`true`/`false`, a hop count, or a
  comma-separated IP/CIDR allowlist) to opt in.
- `src/hooks/onResponse.ts`: client-controlled values in the access-log line (request URL,
  `Referer`, and `User-Agent`) are now sanitized — ASCII control characters, including CR and LF,
  are replaced with the Unicode replacement character `�`, so a crafted header can no longer forge
  or split log entries (CWE-117 log injection).
- `src/defaults/defaultPlugins.ts`: Swagger UI (`/docs`) and the OpenAPI spec endpoints, which
  publish the full endpoint map and were reachable unauthenticated, are now gated behind a new
  `docs` option. It defaults to `true` unless `NODE_ENV === "production"`, where it defaults to
  `false`. `src/start.ts` reads a new `ENABLE_DOCS` env var (`true`/`false`) to override.
- `src/defaults/defaultPlugins.ts`: removed `'unsafe-inline'` from the global Helmet CSP
  `script-src`, which previously weakened XSS protection for every route. Swagger UI now emits its
  own self-contained CSP scoped to the `/docs` routes (via the `staticCSP` option), so the relaxed
  policy no longer applies app-wide.

### Changed

- **Breaking:** removed the unused `clientSecret` field from `KeycloakAuthConfig` (`src/types.ts`).
  A JWKS-based resource server never used it; `KEYCLOAK_CLIENT_SECRET` is no longer read in
  `src/start.ts` and is no longer required to enable Keycloak authentication.
- **Breaking:** `defaultPlugins` no longer enables permissive CORS by default. Cross-origin requests
  are disabled unless an allowlist is supplied via the new `DefaultPluginsOptions.cors` option
  (forwarded to `@fastify/cors`, merged over `{ origin: false }`).

## [0.8.0] - 2026-06-18

### Added

- `src/handlers/methodNotAllowedHandler.ts`: `createMethodNotAllowedHandler(allowedMethods)` —
  factory returning a Fastify route handler that responds `405 Method Not Allowed` with an `Allow`
  header listing the permitted methods; exported from the public API and used by `defaultRoutes` for
  the `/` and `/api/` catch-all method routes
- `src/defaults/defaultRoutes.ts`: default `GET /health` (and `HEAD /health`) endpoint returning an
  `application/health+json` report (IETF "Health Check Response Format for HTTP APIs") with service
  `status`, version/release/service identifiers, `timestamp`, process `uptime`, `environment`
  (Node.js version, platform, arch, pid, `NODE_ENV`), and `memory` usage; other methods respond
  `405 Method Not Allowed`
- `src/defaults/defaultRoutes.ts`: pluggable dependency health checks via
  `defaultRoutes({ healthChecks })`. Checks run concurrently on each `/health` request, are grouped
  into the IETF `checks` object keyed by `componentName:measurementName`, and a thrown check is
  reported as `fail` with the error message in `output`. The overall `status` is the worst of all
  checks (`fail` > `warn` > `pass`); the endpoint responds `200` for `pass`/`warn` and `503` for
  `fail`
- `src/types.ts`, `src/index.ts`: new exported types `HealthStatus`, `HealthCheck`,
  `HealthCheckResult`, and `DefaultRoutesOptions`
- `src/openapi/api.yaml`: documented the `/health` path under a new `health` tag, added the
  `HealthStatus` schema (including the `checks` object), and the `503` response

### Changed

- `src/defaults/defaultRoutes.ts`: the two `/`-and-`/api/` 405 handlers now delegate to
  `createMethodNotAllowedHandler` instead of duplicating the `Allow`-header-and-throw logic; the
  `GET /` and `GET /api/` content-negotiation `switch` statements were simplified to guard clauses
- `src/defaults/defaultPlugins.ts`: extracted the duplicated OpenAPI operation guard into a single
  `isOperationObject` type guard
- `src/launcher.ts`, `src/start.ts`: LogTape `Logger` calls now use LogTape's tagged-template syntax
  (`` logger.error`...` ``) for structured logging, matching the convention in `@darthcav/ts-utils`
  (the Fastify pino-style `request.log`/`reply.log` calls in the hooks are unchanged)
- `src/defaults/getConsoleFastifyLogger.ts`: `name` parameter widened to `readonly string[]`, so
  `defaultFastifyOptions` passes `logger.category` directly instead of copying it with a spread

### Tests

- `src/__tests__/methodNotAllowedHandler.test.ts`: new suite covering the `Allow` header contents
  (multiple methods, single method) and the Boom `405` thrown by `createMethodNotAllowedHandler`
- `src/__tests__/defaultRoutes.test.ts`: new cases covering `GET /health` (200
  `application/health+json` with `status: "pass"` and environment fields, no `checks` when none
  configured), `HEAD /health`, and the `405` responses for `DELETE`/`POST /health`; plus suites for
  dependency checks — `503` aggregation with `pass`/`warn`/thrown (`fail`) checks, and `200`/`warn`
  when the worst check is `warn`

## [0.7.2] - 2026-06-15

### Added

- `src/hooks/preHandler.ts`: `NO_CONTENT_PATHS` set of browser-initiated probe paths (currently the
  Chromium DevTools workspace-discovery endpoint
  `/.well-known/appspecific/com.chrome.devtools.json`); requests whose URL matches are
  short-circuited with an empty `204 No Content` response instead of falling through to the
  `notFound` handler and being logged as 404 errors

### Changed

- `src/hooks/preHandler.ts`: the previously unused `_reply` parameter is now used (`reply`) to send
  the `204` short-circuit response
- `biome.json`: migrated the deprecated `"recommended": true` linter field to the new
  `"preset": "recommended"` form (via `biome migrate`)

### Tests

- `src/__tests__/launcher.test.ts`: added coverage for the DevTools probe path returning `204`

### Dependencies

- `@darthcav/ts-utils` 0.10.4 → 0.10.5
- `@fastify/compress` 8.3.1 → 9.0.0
- `@fastify/swagger-ui` 5.2.6 → 6.0.0
- `@fastify/view` 11.1.1 → 12.0.0
- `@logtape/fastify` 2.1.1 → 2.1.4
- `@logtape/logtape` 2.1.1 → 2.1.4
- `ejs` 5.0.2 → 6.0.1
- `@biomejs/biome` 2.4.15 → 2.5.0
- `@types/node` 25.9.1 → 25.9.3
- `prettier` 3.8.3 → 3.8.4
- `hasown` 2.0.3 → 2.0.4
- `lru-cache` 11.5.0 → 11.5.1
- `semver` 7.8.1 → 7.8.4
- `package-lock.json`: added `libc: ["glibc"]` fields to platform-specific entries

## [0.7.1] - 2026-05-24

### Changed

- `src/defaults/defaultErrorHandler.ts`, `src/defaults/defaultFastifyOptions.ts`,
  `src/defaults/defaultRoutes.ts`, `src/hooks/authPreHandler.ts`, `src/hooks/onResponse.ts`,
  `src/hooks/preHandler.ts`, `src/launcher.ts`: added or expanded JSDoc comments on all exported
  symbols
- `tsconfig.json`: removed inline comment annotations (no functional change)
- Node.js minimum engine version raised to `>=26`
- `Dockerfile`: base image updated from `node:25-alpine` to `node:26-alpine`
- CI workflows (`tests.yml`, `gh-pages.yml`, `publish.yml`): Node.js pinned to `26.x`
- `README.md`, `CLAUDE.md`: updated all Node.js version references from 25 to 26

### Refactored

- `src/defaults/defaultErrorHandler.ts`: extracted private `sendError` helper; HTML/JSON/plain-text
  response dispatch for both Boom and generic error paths now flows through a single function,
  eliminating the duplicated switch block
- `src/hooks/onResponse.ts`: streamlined response logging
- `src/start.ts`: refactored environment variable handling and startup sequence

### Dependencies

- `@darthcav/ts-utils` 0.9.0 → 0.10.4
- `@biomejs/biome` 2.4.12 → 2.4.15
- `@logtape/fastify` 2.0.5 → 2.1.1
- `@logtape/logtape` 2.0.5 → 2.1.1
- `yaml` 2.8.3 → 2.9.0
- `jose` 6.2.2 → 6.2.3
- `@types/node` 25.6.0 → 25.9.1

## [0.7.0] - 2026-04-22

### Changed

- `.prettierrc.json`: `printWidth` reduced from 120 → 100 to align with `template-typescript`
- `CLAUDE.md`: enriched with Git Workflow (branching strategy, conventional commits, pre-merge
  checklist), expanded Commands section (individual test examples), Architecture section
  (entrypoints, build/package, env vars, CI/CD workflows), and additional Code Style note (prefer
  `type` over `interface`)
- `.github/copilot-instructions.md`, `CHANGELOG.md`, `README.md`: prose reflowed to match new
  100-char `printWidth`

## [0.6.0] - 2026-04-01

### Added

- `src/auth/keycloak.ts`: `createKeycloakVerifier(config: KeycloakAuthConfig)` — factory that
  returns a `TokenVerifier` backed by the Keycloak realm's JWKS endpoint; keys are fetched lazily
  and cached with automatic rotation via `jose`
- `src/hooks/authPreHandler.ts`: `createAuthPreHandler(authPaths)` — factory that compiles picomatch
  glob patterns once and returns a global Fastify `preHandler` hook; routes whose URL matches a
  pattern require a valid bearer token via the `verifyToken` decorator; non-matching routes pass
  through unconditionally
- `src/types.ts`: `KeycloakAuthConfig` — Keycloak connection config (url, realm, clientId,
  clientSecret)
- `src/types.ts`: `TokenVerifier` — async function type receiving the raw `Authorization` header and
  returning `true`/`false`
- `src/types.ts`: `authPaths?: string[]` on `LauncherLocals` — picomatch glob patterns for protected
  routes (e.g. `["/api/**"]`); when `undefined`, authentication is disabled
- `src/types.ts`: `authRealm?: string` on `LauncherLocals` — protection-space label for the
  `WWW-Authenticate: Bearer realm="..."` challenge (RFC 6750); defaults to `"api"` when omitted;
  populated from `KEYCLOAK_REALM` by `start.ts`
- `src/types.ts`: `verifyToken?: TokenVerifier` on `LauncherOptions`; Fastify module augmentation
  exposing `locals: LauncherLocals` and `verifyToken: TokenVerifier` as first-class decorators on
  `FastifyInstance`
- `src/types.ts`: `DefaultPluginsOptions` — exported options type for `defaultPlugins`
- `src/defaults/defaultPlugins.ts`: `@fastify/swagger` (static mode, fully inlined OpenAPI document)
  and `@fastify/swagger-ui` (served at `/docs/`) plugins; optional `keycloakAuth` injects an
  `openIdConnect` security scheme with the realm's discovery URL into the OpenAPI document
- `src/defaults/defaultPlugins.ts`: `connectSrc` CSP directive allowing `https://cdn.jsdelivr.net/`
  — fixes browser console error when fetching Bootstrap source maps
- `src/defaults/defaultRoutes.ts`: `GET /api/` route returning a JSON welcome message
  (content-negotiated; 406 for non-JSON); `DELETE|PATCH|POST|PUT /api/` returning 405 with
  `Allow: GET, HEAD`
- `src/openapi/api.yaml`: full OpenAPI 3.1 document with `operationId` on all operations,
  `WelcomeMessage` and `Error` component schemas, and a placeholder `openIdConnect` security scheme
  (overridden at runtime by `defaultPlugins`)
- `src/views/index.ejs`: link to `/docs/` OpenAPI documentation
- `src/start.ts`: reads `API_AUTH_PATHS` (comma-separated picomatch globs), `KEYCLOAK_URL`,
  `KEYCLOAK_REALM` (also set as `locals.authRealm`), `KEYCLOAK_CLIENT_ID`, and
  `KEYCLOAK_CLIENT_SECRET` env vars
- `jose` production dependency for JWKS fetching and JWT verification
- `picomatch` production dependency for glob pattern matching; `@types/picomatch` dev dependency

### Fixed

- `src/defaults/defaultPlugins.ts`: `postProcessor` was `async` inside `forEach`, silently dropping
  all Promises and returning an unresolved `Promise` as the swagger document — Swagger UI showed
  "invalid version field". Fixed by resolving `$ref` schemas synchronously with `readFileSync` +
  `for...of` before building the plugin map, and switching to `specification: { document }` (inline)
  instead of `specification: { path, postProcessor }`
- `src/defaults/defaultPlugins.ts`: `$ref` path built with `` `${baseDir}/src/openapi/` `` string
  interpolation broke when `baseDir` was `null` (resolved to `"null/src/openapi/"`); now uses
  `join(srcDir, "openapi", ...)`
- `src/defaults/defaultRoutes.ts`: `this?.locals?.pkg?.name` in an arrow function always resolved to
  `undefined` (arrow functions have no own `this`); replaced with `request.server.locals` via the
  new module augmentation
- `src/openapi/api.yaml`: removed invalid `content` block on `HEAD` 200 response (HEAD responses
  must not have a body)
- `src/openapi/schemas/Error.yaml`: `$schema` updated from JSON Schema draft-07 to 2020-12 (required
  by OpenAPI 3.1); `code` field type corrected from `string` to `integer`

### Changed

- `src/types.ts`: `pkg?: object` widened to `pkg?: Record<string, unknown>` for typed property
  access
- `src/defaults/defaultPlugins.ts`: `OpenAPI` import replaced with `OpenAPIV3_1` for precise typing
  of the swagger document and schema objects in the `$ref` resolution loop
- `src/launcher.ts`: conditionally registers `createAuthPreHandler(locals.authPaths)` as a global
  `preHandler` hook when `authPaths` is non-empty; registers `verifyToken` as a Fastify decorator;
  falls back to `async () => false` when not provided

### Tests

- `src/__tests__/keycloak.test.ts`: new suite for `createKeycloakVerifier` using a live mock JWKS
  server and real RS256 key pair; covers undefined header, non-Bearer header, valid JWT, wrong
  issuer, expired JWT, malformed token, and trailing-slash URL normalisation
- `src/__tests__/defaultPlugins.test.ts`: updated plugin count assertion (7 → 9); added checks for
  `@fastify/swagger` and `@fastify/swagger-ui`; added OpenAPI document assertions for the
  auth-enabled and auth-disabled variants
- `src/__tests__/defaultRoutes.test.ts`: added `GET /api/` (200 + 406), `HEAD /api/` (200), and
  `DELETE|PATCH|POST|PUT /api/` (405) coverage; added `authPaths=["/api/**"] + mock verifyToken`
  suite (401/200 + 405 under auth, 200 for non-protected path); added `custom authRealm` suite
  asserting the `WWW-Authenticate` challenge reflects `locals.authRealm`; added `no authPaths` suite
  (all routes public)
- `src/__tests__/launcher.test.ts`: added tests for `statusCode > 599` reset-to-500 and valid
  4xx–5xx status preservation (503) in `defaultErrorHandler`

## [0.5.1] - 2026-03-30

### Fixed

- `Dockerfile`: corrected `ENTRYPOINT` exec-form — was a single string `"node src/start.ts"`
  (invalid), now properly split as `"node", "src/start.ts"`

### Changed

- `Dockerfile`: runtime `WORKDIR` moved from `/app` to `/home/${APP_USER}/app` (inside the `node`
  user's home directory)

### Dependencies

- `prettier`: unpinned range `^3.8.1` → exact `3.8.1`

## [0.5.0] - 2026-03-30

### Changed

- `src/start.ts`: `HOST` and `CONTAINER_EXPOSE_PORT` env vars now resolved here and passed as
  `locals` to launcher
- `src/launcher.ts`: removed `env` import; port default simplified to plain literal `8888` (env var
  reading moved to `start.ts`)
- `.env.example`: added `HOST` and `CONTAINER_EXPOSE_PORT` entries
- `.prettierrc.json`: added Prettier configuration for markdown files (`proseWrap`, `printWidth`,
  `embeddedLanguageFormatting`)
- `README.md`: formatting improvements

## [0.4.0] - 2026-03-29

### Changed

- `Dockerfile`: replaced `CMD ["npm", "run", "start"]` with `ENTRYPOINT` running `node src/start.ts`
  directly
- `Dockerfile`: removed `COPY .env.example .env.local` — environment is now supplied via Docker env
  vars at runtime
- `.env.example`: removed `LOCALHOST` variable
- Added `compose.yml` for pulling and running the published GHCR image

## [0.3.4] - 2026-03-29

### CI

- `docker/login-action` v3 → v4
- `docker/metadata-action` v5 → v6
- `docker/build-push-action` v6 → v7

## [0.3.3] - 2026-03-29

### Changed

- `Dockerfile` rewritten as a multi-stage build (`build` → runtime)
- `Dockerfile`: base image configurable via `BUILD_IMAGE` build arg (default `node:25-alpine`)
- `Dockerfile`: runtime user/group configurable via `APP_USER` / `APP_GROUP` build args (default
  `node:node`); use `user:` in docker-compose to override at runtime
- `Dockerfile`: exposed port configurable via `CONTAINER_EXPOSE_PORT` build arg, also set as a
  runtime `ENV` (default `8888`)
- `Dockerfile`: `build` stage runs `npm ci --no-audit --no-fund` (all dependencies, so the `prepare`
  lifecycle hook compiles TypeScript via `tsc`)

### Dependencies

- `@darthcav/ts-utils` 0.8.4 → 0.8.5
- `fastify` 5.8.2 → 5.8.4
- `@logtape/fastify` 2.0.4 → 2.0.5
- `@logtape/logtape` 2.0.4 → 2.0.5
- `@biomejs/biome` 2.4.8 → 2.4.9
- `typedoc` 0.28.17 → 0.28.18

### CI

- `actions/configure-pages` v5 → v6
- `actions/deploy-pages` v4 → v5
- `codecov/codecov-action` v5 → v6

## [0.3.1] - 2026-03-22

### Fixed

- Codecov badge URL: moved token to query parameter (`?token=K8Q4T4N9SG`)

### Dependencies

- `@darthcav/ts-utils` 0.8.2 → 0.8.4

## [0.3.0] - 2026-03-22

### Added

- `test:coverage:lcov` script for generating LCOV coverage reports
- `start` script as a named entry in package.json scripts
- Codecov integration in CI workflow for coverage reporting
- Biome `useImportsFirst` nursery rule
- Author URL in `package.json`

### Changed

- Bumped version to 0.3.0
- README: Node.js badge now links to nodejs.org; coverage badge replaced with Codecov badge
- Simplified `files` field in `package.json` to use directory-level entries
- Dependabot: set `target-branch: dev` for both npm and GitHub Actions update groups
- CI/CD workflows: pinned action versions to major version only (e.g. `v6.0.2` → `v6`)
- Renamed CI workflow to `lint/test/coverage CI`
- `main()` call in `start.ts` updated to match new `@darthcav/ts-utils` signature
- Reordered exports in `index.ts` (`onResponse` before `preHandler`)

### Dependencies

- `lru-cache` 11.2.6 → 11.2.7
- `safe-regex2` 5.0.0 → 5.1.0
- `yaml` 2.8.2 → 2.8.3

## [0.2.0] - initial release
