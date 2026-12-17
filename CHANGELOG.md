# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - Unreleased

The first stable release. Alignment with `@darthcav/ts-utils` (package scripts, CI workflows, agent
instructions), fixes for the updated dependencies (`@darthcav/ts-utils` 1.x, `@fastify/static` 11,
Fastify's `logController`, removed plugin options), the fixes of a full code review (security,
simplification, tests, and types), redesigned views that load Bootstrap from the package instead of
a CDN, and a container image that Docker and Podman build, published with Podman. `launcher` is
replaced by `createServer`, which does not listen, and the OpenAPI document and several public types
change incompatibly: read **Breaking changes** before upgrading.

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
  `src/openapi/` is removed from the package, and `yaml` is no longer a dependency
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

- `createServer()` registers the auth hook as an `onRequest` hook instead of a `preHandler` hook. As
  a `preHandler`, it ran after the request body had been parsed, decompressed, and validated, so an
  unauthenticated request to a protected route with a body schema got `400 Bad Request` instead of
  `401`, and the server did that work for anonymous clients
- `@fastify/compress` no longer decompresses request bodies on every route
  (`ts-http-server/compress/request-decompression-unbounded-past-bodylimit`). A body of a few
  hundred bytes sent to the unauthenticated CORS preflight route (`OPTIONS` on any path) was
  inflated up to hundreds of MiB, past `bodyLimit`, after the `413` response. Request decompression
  is now opt-in per route (`decompress: {}`) and accepts `gzip` and `deflate` only; response
  compression is unchanged
- `createServer()` registers the `routes` after the `plugins`
  (`ts-http-server/launcher/routes-map-registered-before-plugin-onroute-hooks`). The routes were
  added before any plugin loaded, so `onRoute`-based controls (a per-route `helmet` option, rate
  limiting, per-route `compress`/`decompress`) silently skipped them
- `logRequest` escapes the request ID like the URL and the address. With `requestIdHeader` set in
  `fastifyOptions`, a client-supplied ID holding `{`, `}` or `%` could rewrite or hide the debug
  access log message, and a custom `genReqId` returning a line break could forge a log line
- Log messages with client or error text are escaped
  (`ts-http-server/defaults/defaultErrorHandler/unsanitized-error-log-lines`,
  `ts-http-server/hooks/onResponse/log-template-and-ip-not-neutralized`). `defaultErrorHandler`
  logged error messages and stacks as is, so a newline in a validation error path or in an error
  message forged extra log records. The access log replaced control characters but passed `{`, `}`
  and `%` through, which LogTape read as template and printf syntax, so a client could hide or
  rewrite parts of its own record. Control characters are now shown as escapes (`\r\n` instead of
  `�`), `{`, `}` and `%` are logged literally, the quotes in `Referer` and `User-Agent` are escaped,
  and a `request.ip` that is not a valid IP address is logged as `-`
- `/health` no longer returns the error message of a health check that throws
  (`ts-http-server/defaults/defaultRoutes/health-check-error-output-disclosure`). Driver errors such
  as `connect ECONNREFUSED 10.20.30.40:6379` reached anonymous clients and were not logged. Such a
  check is now reported with the `output` `Check failed`, and its error is logged through the
  request logger; a check that returns `{ status: "fail", output }` keeps its own text
- `defaultErrorHandler`: an error page that fails to render no longer exposes the render error
  (`ts-http-server/defaults/error-page-render-failure-fastify-fallback-leaks-error-message`). The
  failure went to Fastify's fallback handler, which answered with the EJS error: absolute paths,
  template source and internal error text. The handler now logs the render error and answers in
  plain text. The views get an empty `pkg` when `locals.pkg` is unset, so the default layout no
  longer fails without it, and the HTML error page is sent as `text/html; charset=utf-8`
- The OpenAPI document declares no document-level `security` requirement: only the operations of the
  routes that set `config.auth` carry the `bearerAuth` requirement (an HTTP `bearer` scheme) and a
  `401` response, decided by the same test as the auth hook, so `/health` and the other public
  routes are not documented as requiring a token
- The container image sets `NODE_ENV=production`
  (`ts-http-server/docker/image-omits-node-env-production`). Without it, a container started as the
  README showed served `/docs`, the OpenAPI document, and the runtime paths of the home page to
  anonymous clients. Set `ENABLE_DOCS=true` or another `NODE_ENV` to opt back in
- The token verifier accepts access tokens only
  (`ts-http-server/auth/keycloak-verifier-no-token-type-or-exp-binding`). It accepted any RS256
  token of the realm whose audience was the client, including ID tokens, logout tokens, and tokens
  without `exp`. Tokens now need `exp` and `iat`, and are refused when typed as another kind of
  token: a JWT header `typ` other than `at+jwt` or `JWT`, or a `typ` claim other than `Bearer`
  (Keycloak's ID tokens). `HS*` and `none` stay refused
- `defaultFastifyOptions()` sets `requestTimeout` to 120 seconds
  (`ts-http-server/fastify-defaults/missing-request-connection-timeouts`). Fastify's default of `0`
  replaced Node's 300-second limit, so a client that sent headers but never finished its body kept
  the connection, and `fastify.close()`, waiting forever. Such requests now get a
  `408 Request Timeout`
- `createServer()` caps the concurrent connections at `maxConnections` (default `10000`)
  (`ts-http-server/fastify-defaults/no-aggregate-connection-cap-fd-exhaustion`). Without a cap, idle
  sockets from one client could use up the file descriptors, and static files, views, `/health` and
  new connections failed with `EMFILE`. It throws a `RangeError` for a `maxConnections` that is
  neither an integer from 1 nor `Infinity`, since Node drops every connection for `0` or a negative
  number and sets no limit for `NaN`. `/health` also answers without its `memory` figures when
  `process.memoryUsage()` fails, instead of failing
- `publish.yml`: the `image` job needs `publish`
  (`ts-http-server/release/ghcr-push-outside-npm-environment-gate`). It ran right after `verify`,
  outside the `npm` environment's approval, so a `v*` tag push repointed the GHCR image tags without
  that approval. The image is now pushed after the npm package is published
- An empty `HOST` (e.g. `HOST=` in an env file) binds `localhost` instead of every interface.
  `readConfig()` trims `HOST` and turns an empty one into `localhost`: Node listens on `::` for an
  empty host, which exposed the server on the network
- `readConfig()` validates the environment instead of accepting bad values silently. The server
  refuses to start when `PORT` is not an integer from 1 to 65535 (`8888.5`, `70000`, `0x1f` or `abc`
  were accepted or replaced by `8888`), when `TRUST_PROXY` is not `true`, `false` or an allowlist of
  IP addresses and CIDR ranges (`False` or a mistyped address made `createServer()` throw
  `invalid IP address` from inside Fastify), or when `ENABLE_DOCS` is neither `true` nor `false`
- Container image: the base image is fully qualified and pinned by digest
  (`docker.io/library/node:26-alpine@sha256:…`), so Podman never resolves a short name, and
  Dependabot updates the digest (`docker` ecosystem, monthly, Node.js majors excluded);
  `BUILD_IMAGE` still replaces it. The image sets `HOST=0.0.0.0`, so `podman run -p` works without
  `-e HOST`, copies the app with `COPY --chown` instead of a second `chown -R` layer, and no longer
  ships `.env.example`. The build stage removes `src/__tests__`, so the tests stay out of the image
  even when a builder ignores `.containerignore` (Docker reads only `.dockerignore`). It has no
  `HEALTHCHECK`, which the OCI format cannot hold: the README's Container health check section
  defines the check at run time
- `defaultErrorHandler` sends the headers of Boom errors (`error.output.headers`). They were
  dropped, so a Boom `401` lost its `WWW-Authenticate` challenge and a `429` its `Retry-After`.
  `createMethodNotAllowedHandler` and the auth hook now set `Allow` and `WWW-Authenticate` on the
  Boom error instead of on the reply
- `defaultErrorHandler` handles thrown values that are not `Error`s (e.g. `throw "text"`). It failed
  on them, and Fastify's fallback handler answered with the handler's own `TypeError` message
  (`Cannot read properties of undefined (reading 'length')`). Such values now answer `500` with the
  reason phrase only, and are logged as `Non-error value thrown: …`. Its first parameter is typed
  `unknown` instead of `FastifyError`
- The auth hook sets its `WWW-Authenticate` challenge without the realm, which `locals.authRealm`
  wrote into the header unquoted (a realm such as `a", error="x` changed the challenge)
- `createOidcVerifier()` allows 5 seconds of clock skew on `exp`, `iat` and `nbf`, and takes an
  optional `logger`: failures to get or use the provider's keys (an unreachable discovery or JWKS
  endpoint, an error response) are logged at `warn`, so an outage of the provider that answers every
  protected request with `401` is no longer silent; rejected tokens are logged at `debug`, without
  the token. After a failure to get the discovery document or the keys, it does not ask the provider
  again for 10 seconds, and verifies with the keys it has cached meanwhile
- `/health`, `/api/`, and every response of `defaultErrorHandler` are sent with
  `Cache-Control: no-store`. Without a cache policy, shared caches could store the health report
  (with its runtime details) and per-request error pages. Static files and the home page keep their
  caching
- The access log no longer stores query strings, which often carry tokens or personal data
  (`?token=…`, `?email=…`). The `logResponse` and `logRequest` hooks log the request path, with a
  non-empty query shown as `?…`, and `Referer` as the origin and path of its URL (without
  credentials, query, or fragment)
- The global CSP sends `upgrade-insecure-requests` only when `NODE_ENV` is `production`. Over plain
  HTTP from a LAN address (a usual development setup), browsers upgraded the page's own CSS and
  JavaScript requests to HTTPS, so the pages loaded without styles and scripts
- `/health` no longer waits for a hanging health check. Each check has
  `DefaultRoutesOptions.healthCheckTimeout` milliseconds (default `5000`) to finish; a check still
  running then is reported as `fail` with the `output` `Check timed out`, and logged. A check that
  never settled held the response, and the connection, until the client gave up. `defaultRoutes()`
  throws a `RangeError` for a timeout that is not an integer from 1 to 2147483647
- `defaultErrorHandler`: Boom 500 errors no longer expose their message. The handler copied
  `error.message` into Boom's payload, undoing Boom's generic `An internal server error occurred`.
  The payload is now sent as is, and Boom 5xx errors are logged with their real message and stack
- `@fastify/static` 11 no longer serves dotfiles (its `dotfiles` option now defaults to `"ignore"`
  instead of `"allow"`), so files such as `.env` or `.git/config` left in `src/public/` answer
  `404`. `README.md` shows how to set `dotfiles: "allow"` to serve them again
- The global CSP no longer allows `https://cdn.jsdelivr.net/` (`script-src`, `connect-src`) or
  Google Fonts (`font-src`): the views load everything from the server, so pages make no third-party
  requests. `style-src` is `'self'` instead of Helmet's default `'self' https: 'unsafe-inline'`,
  which blocks inline styles and stylesheets from other origins. Views of a `baseDir` that load
  scripts, styles, or fonts from a CDN, or use inline styles, need the matching sources in the
  `@fastify/helmet` options
- The home page no longer shows the Node.js binary path and the working directory when `NODE_ENV` is
  `production`. The views get a `production` flag in their default context for it
- Every response carries `Permissions-Policy: camera=(), geolocation=(), microphone=()`, which
  `@fastify/helmet` does not set, from the new `permissions-policy` entry of `defaultPlugins()` (its
  `policy` option holds the header value)

### Changed

- `defaultPlugins()` takes the environment as a `nodeEnv` option, as `defaultRoutes()` and
  `createOidcVerifier()` do, instead of reading `NODE_ENV` itself; they default to `NODE_ENV` when
  called, now trimmed (`development` when unset or empty). The bundled server passes the `NODE_ENV`
  it read to `defaultPlugins()` and `defaultRoutes()`
- `ServerOptions.plugins`, `routes` and `decorators` take any iterable of `[name, value]` pairs: the
  `Map`s of `defaultPlugins()` and `defaultRoutes()`, a read-only map, or an array. `createServer()`
  reads them once, when called, so a one-shot iterator registers every entry and entries added later
  are not registered, and it throws for a name given twice
- `readConfig()` takes a read-only environment (`Readonly<Record<string, string | undefined>>`): it
  only reads it
- `defaultErrorHandler` answers an error that is not a Boom error as a Boom error of its status
  without a message: a `500` now has Boom's generic message `An internal server error occurred`, as
  a Boom `500` already had, instead of `Internal Server Error`; a status without a reason phrase
  (e.g. `499`) answers `Unknown` instead of `Bad Request` or `Internal Server Error`; and the plain
  text body is `<error> :: <message>`, as for Boom errors
- A health check's `run` gets an `AbortSignal` that aborts when the check outlives
  `healthCheckTimeout`, and only then, so a check that passes it on (e.g. to `fetch`) stops instead
  of running on. The timer is cleared once the check settles, so a finished check holds no timer
- `createMethodNotAllowedHandler()` takes Fastify's `HTTPMethods` and returns a
  `RouteHandlerMethod`, so the method names autocomplete
- Views: redesigned with Bootstrap 5.3.9 (was 5.3.8). The home page has a header with the package
  name, version, and description, links to the docs and `/health`, and a runtime card; the error
  page shows the status, message, and path, with a link back home. A navbar button switches between
  auto (the system's light or dark mode, the default), light, and dark, and remembers the choice
  (`src/public/js/color-mode.js`). The pages use the system font instead of Roboto from Google
  Fonts, and no longer load Bootstrap's JavaScript
- Views: `layout.ejs` holds the page skeleton, and `defaultPlugins()` makes it the `@fastify/view`
  layout when the views folder has one, so `index.ejs` and `_error.ejs` hold only their content.
  `include/header.ejs`, `include/footer.ejs`, and `src/public/css/main.css` are removed; the view
  data is unchanged
- Bootstrap's CSS is vendored in `src/public/vendor/bootstrap/` (232 KB, 31 KB gzipped) and served
  at `/vendor/bootstrap/`, instead of coming from jsDelivr with its version and SRI hashes written
  in the views. Its source is the `bootstrap` dev dependency, which Dependabot updates in a PR of
  its own
- `src/start.ts`: shuts down through the `shutdown` option of `main()` from `@darthcav/ts-utils`,
  which closes the server once, then flushes the logs, instead of custom `SIGINT`/`SIGTERM` handlers
  next to `defaultInterruptionHandler: false`. After a signal, the process now ends as killed by it
  (status 130/143) instead of exiting with 0; as PID 1 in a container, it still exits with 0
- `defaultErrorHandler`: non-Boom 4xx errors are logged at `info` level; 5xx errors are still logged
  at `error` level with their stack
- `/health` reports the `NODE_ENV` of startup instead of reading `process.env` on every request:
  `defaultRoutes()` takes it from the new `nodeEnv` option, or from `NODE_ENV` when it is called (an
  empty value now reports `development` too). `readConfig()` returns `nodeEnv`, and `npm start`
  passes it
- `npm start` loads `.env.local` only when it exists (`--env-file-if-exists`), so the file is
  optional. The test scripts no longer load it, so they run as in CI: the `NODE_OPTIONS` of
  `.env.example` (`--no-warnings`) hid the deprecation warnings of the test run
- `.env.example` is an example for local development: `NODE_ENV` is empty, so the development
  defaults apply, instead of `production`, which turned `/docs` off and refused an `http:`
  `OIDC_ISSUER` such as a local Keycloak. `NODE_OPTIONS` is a commented-out example without
  `--no-warnings`, so `npm start` shows the deprecation warnings of Node.js and Fastify. Comments
  explain `HOST` in a container's env file and `NODE_ENV`, and the README's Configuration section
  documents `NODE_OPTIONS`
- `npm run test:coverage` and `npm run test:coverage:lcov` leave `src/__tests__` out of the report
  and fail below 100% line, branch, and function coverage
- The container image installs only the production dependencies
  (`npm ci --omit=dev --ignore-scripts`): it runs `src/start.ts` directly, so it no longer contains
  the dev dependencies or a build
- `createMethodNotAllowedHandler()` and `DefaultRoutesOptions.healthChecks` take `readonly` arrays,
  so `as const` tables can be passed
- Views: `defaultPlugins()` puts the navbar `menu` in the views' default context instead of
  `layout.ejs` building it, the color mode icons are in `partials/color-mode-icons.ejs`, and
  `color-mode.js` no longer fails when the button has no label
- `PluginEntry` is generic over the plugin's options type, `PluginEntry<Options>`, and
  `definePlugin()` returns the entry with the plugin's own options type, so `entry.opts` is typed.
  The type parameter defaults to `any`, so a `Map<string, PluginEntry>` still holds every plugin's
  entry
- Biome checks every supported file outside the generated and vendored folders and the `.gitignore`
  entries, instead of a list of folders. `.gitignore` ignores only `.claude/settings.local.json`, so
  shared Claude Code settings can be tracked, and `tsconfig.build.json` also leaves `*.test.ts`
  files outside `src/__tests__` out of `dist/`
- `npm run lint` and `npm run lint:fix` no longer pass `--ignore-path .gitignore` to Prettier, which
  reads `.gitignore` and `.prettierignore` by default; the flag replaced that list, so a
  `.prettierignore` would have been skipped

### Added

- `scripts/fs-utils.ts`: cross-platform `rm` and `mkdir` for the package scripts, used by
  `npm run clean` and `npm run test:coverage:lcov` instead of `node -e` one-liners
- `.githooks/pre-commit`: a Gitleaks scan of the staged changes that blocks commits on findings or
  scan errors. Enable it after cloning with `git config --local core.hooksPath .githooks`
- `npm run check:exports`: builds the package, compiles the `type-tests/` consumer fixtures against
  the built declarations, then runs `scripts/check-exports.ts`, which fails when an export target is
  missing from `dist/` or an entry point cannot be imported by name. `tsconfig.json` type-checks
  `scripts/` and Biome lints it; `tsconfig.build.json` limits the build to `src/`
- `.gitattributes`: keeps LF line endings on every platform
- `npm run vendor`: copies Bootstrap's CSS and license from the `bootstrap` dev dependency to
  `src/public/vendor/bootstrap/`; a test fails while the copy differs from the installed package
- `PackageMetadata`, the type of `ServerLocals.pkg`, with `name`, `version` and `description` typed
  `string`. The default routes and the OpenAPI document leave out a `name`, `version` or
  `description` that is not a string; `/health` sent it as is before
- `definePlugin(plugin, opts)` creates an entry of the `createServer()` `plugins`, checking `opts`
  against the plugin's own options type; `defaultPlugins()` uses it
- `HealthReport`, the type of the `/health` body
- `readConfig(env)` and its `AppConfig` and `AuthConfig` types are exported, so a server of your own
  reads and validates the environment variables of the bundled one
- `createServer()` options `errorHandler` and `notFoundHandler`, used in place of
  `defaultErrorHandler` and the Boom 404 handler: Fastify throws for a second not-found handler in
  the root scope and warns about a second error handler, so neither could be replaced on the
  returned instance

### Fixed

- `defaultPlugins()` and `defaultRoutes()` give each call its own copies of the OpenAPI and route
  schemas. All calls shared the same objects, so a caller that added a schema to the
  `components.schemas` of its `@fastify/swagger` options, or changed a route's `schema`, changed the
  OpenAPI document and the response schemas of every server in the process
- `logResponse` logs the response size only when `Content-Length` is a valid length (digits only,
  RFC 9110). A handler that set a malformed value on a streamed response got `NaN` (`abc`, a
  repeated header) or a made-up size (`0x10` as `16`, `1e3` as `1000`) in the access log; such
  values now log as `-`, like a missing header
- `defaultErrorHandler` answered every error with `{"message":"request.accepts is not a function"}`
  when the caller's plugins left out `@fastify/accepts`, since `createServer()` always installs it.
  `createServer()` now always registers `@fastify/accepts`, which the handler and the default routes
  use
- `/health` answered `500` when a health check was named after an `Object.prototype` member, such as
  `constructor` or `toString`: the results were grouped in a plain object. A check named `__proto__`
  was lost as well. Each name now gets its own entry in `checks`
- `defaultErrorHandler`: Fastify's own client errors, such as an invalid JSON body (`400`) or an
  unsupported content type (`415`), answered `500 Internal Server Error`. Non-Boom errors now keep
  their own 4xx/5xx `statusCode`, as in Fastify's default handler, and status codes without a reason
  phrase get `Bad Request` or `Internal Server Error`
- `defaultPlugins()` from the built package: without `baseDir`, it looked for the views, static
  files, and OpenAPI document in `dist/`, which holds none of them, so the README usage example
  failed with `ENOENT` on `dist/openapi/api.yaml` outside production. It now uses the package's own
  `src/` folder
- `defaultFastifyOptions`: replaced Fastify's deprecated top-level `disableRequestLogging` option
  (`FSTDEP023`, to be removed in Fastify 6) with
  `logController: new LogController({ disableRequestLogging: true })`
- `defaultPlugins`: removed options the plugins no longer support (`@fastify/swagger`'s
  `exposeRoute`, and Swagger UI's `jsonEditor` and `showRequestHeaders`). Each plugin's options are
  now checked with `satisfies` against the plugin's own options type, so such options fail the
  typecheck
- `npm run build` compiles with `tsconfig.build.json`, so the published `dist/` no longer contains
  the compiled tests (`dist/__tests__`)
- OpenAPI document: the `Error` schema and its examples described `{ code, message }`, but error
  responses carry Boom's `{ statusCode, error, message }`. The `/health` path now also lists its
  `OPTIONS` 405 response
- OpenAPI document: `info.version` was stuck at `0.6.0`; it is now `locals.pkg.version`, as
  `/health` reports it
- Views: on error pages, the Home link pointed to `/index.html`, a 404; it now points to `/`. The
  navbar used Bootstrap 4 attributes and classes (`data-toggle`, `data-target`, `font-weight-bold`),
  so its toggle button did nothing with Bootstrap 5. The home page linked to `/docs/` even with the
  docs off; the views now get the `docs` flag
- `src/public/README.md` was served at `/README.md`; removed
- Views: on small screens, the home page table ran off the screen; the light cyan page heading had a
  contrast of 2:1, below the WCAG minimum of 3:1 for large text
- `src/public/images/favicon.ico` moved to `src/public/favicon.ico`: browsers look for
  `/favicon.ico` when a response has no icon link (e.g. `/health` and `/api/`), which answered `404`
  and logged an error
- `defaultRoutes`: `OPTIONS /api/` answered `404`, while `OPTIONS /` and `OPTIONS /health` answered
  `405` with `Allow: GET, HEAD`. All three now answer `405` (with `@fastify/cors` allowing an
  origin, CORS still answers `OPTIONS` requests first). The three default paths share one helper for
  their `GET` and `405` routes, and the OpenAPI document lists `OPTIONS /api/`
- `GET /api/` answered `Welcome to the index page of the server API :: undefined` without
  `locals.pkg.name`; the message now leaves the name out
- The Chromium DevTools probe gets its empty `204` also with a query string
  (`/.well-known/appspecific/com.chrome.devtools.json?v=1`), instead of a logged `404`; it is a
  hidden `DEVTOOLS_PROBE` route of `defaultRoutes()` (`GET` and `HEAD`) instead of a check in the
  request-logging hook, which ran for every request and method
- The OpenAPI schema of the `/health` check results lists `time` as required: the handler always
  sets it
- `/health` checks the value each check resolves to: anything but a plain object whose `status` is
  `pass`, `warn` or `fail`, with string `componentId`, `componentType`, `observedUnit` and `output`
  when present, is reported as `fail` with the `output` `Invalid check result` and logged. A
  JavaScript check resolving to a string or `null` made `/health` answer `500`, and one with an
  unknown status (`{ status: "bogus" }`) ranked below `pass`, so the report said `pass`
- `defaultPlugins()` drops the `cors` options set to `undefined` before merging them over its
  `{ origin: false }` default: `cors: { origin: undefined }` (from a JavaScript caller, or a caller
  without `exactOptionalPropertyTypes`) erased the same-origin default, and `@fastify/cors` then
  answered every request with `500`
- `createServer()` drops the `fastifyOptions` set to `undefined` (by a JavaScript caller, or a
  caller without `exactOptionalPropertyTypes`) before merging them over `defaultFastifyOptions()`:
  `{ requestTimeout: undefined }` turned the 120-second request timeout off, and
  `{ logController: undefined }` or `{ loggerInstance: undefined }` brought back Fastify's own
  request logging or left LogTape. Any other value, `0` or `false` included, still replaces the
  default

### Refactored

- `defaultErrorHandler`: narrows Boom errors with `isBoom` from `@hapi/boom` instead of a double
  assertion, and drops a dead `!reply.statusCode` check
- `defaultFastifyOptions`: calls LogTape's `getLogTapeFastifyLogger` directly; the internal
  `src/defaults/getConsoleFastifyLogger.ts` wrapper is removed
- `defaultPlugins`: Swagger UI hides its top bar with its own `layout: "BaseLayout"` instead of an
  `onComplete` callback that removed it from the DOM
- `createServer`: imports the hooks from their modules instead of `index.ts`, removing an import
  cycle
- Package scripts: Node built-ins (`node -e`) replace `shx`, and test globs are quoted with escaped
  double quotes, so the scripts also run under `cmd.exe`
- `readConfig()`: one small parser per environment variable group instead of one long function
- Duplicated code merged: one `quotedString()` quotes the logged headers, one `packageInfo()` reads
  the string fields of `locals.pkg`, the `401` message is one constant, the error handler uses
  Boom's `Payload` type, and one ordered list of the health statuses, `HEALTH_STATUSES`, gives the
  schema `enum` and the worst status, and a type test keeps it equal to the `HealthStatus` type
- The `Error` and `/health` object schemas are built with `objectSchema<T>()` from their types
  (Boom's `Payload`, `HealthReport` and its parts): a property added to, removed from or made
  optional in a type fails the typecheck until the schema follows, instead of being dropped from the
  response
- Standard APIs replace hand-written code: `createServer()` adds the routes in an `async`
  `fastify.after()` callback instead of a skip-override plugin (so a route that Fastify refuses
  rejects `ready()`), the `permissions-policy` plugin is wrapped with `fastify-plugin`, a health
  check runs through `Promise.try()` and `Promise.withResolvers()`, and the error handler builds a
  Boom error instead of looking up `STATUS_CODES`
- The option types live next to their functions: `OidcVerifierOptions` in `src/auth/oidc.ts`,
  `DefaultPluginsOptions` in `src/defaults/defaultPlugins.ts`, `DefaultRoutesOptions` and the health
  types in `src/defaults/defaultRoutes.ts`, and `ServerOptions` in `src/server.ts`; `src/types.ts`
  keeps the types several modules share. The package entry point exports the same types
- `defaultRoutes`: the `/health` status is the worst check status by rank, in the same pass that
  groups the checks, instead of a separate `worstStatus()` comparison
- `src/start.ts` only reads the environment, creates the server and listens in `main()`; the server
  options (locals, plugins, routes, and `trustProxy`) are built by
  `createAppOptions(config, logger)` in the new `src/app.ts`, which is not exported
- `readConfig()` and `createAppOptions()` drop the `undefined` options with the internal
  `omitUndefined()` instead of `...(x ? { key: x } : {})` spreads; `AppConfig`'s optional fields are
  omitted when unset
- `src/index.ts` re-exports the public API directly (`export { createServer } from …`) instead of
  importing every binding first
- `defaultErrorHandler`: the internal `sendError()` takes the error body and plain text in an
  options object instead of seven positional parameters
- The helper modules move to `src/utils/`: `acceptedType`, `definePlugin`, `escapeLogText`, `logUrl`
  (from `src/hooks/`), `nodeEnv` (renamed `resolveNodeEnv`, after its function), `omitUndefined`,
  `packageInfo` and `quotedString`. The package exports are unchanged

### Tests

- The HTTP suites wait for the server to listen instead of fixed sleeps, so the suite runs in about
  a second instead of ten
- The HTTP suites and the mock OpenID Connect provider listen on port `0`, through a `startServer()`
  helper that returns the server and its base URL, instead of fixed ports from a registry in
  `AGENTS.md`
- The suites get their `locals` from a `testLocals()` helper instead of eleven copies of the same
  fixture
- The request decompression suite checks the response statuses only, with a gzip bomb that answers
  `413` on a route that inflates it as the control, instead of spying on the zlib factories of
  `@fastify/compress`, whose no-call assertions would still pass had the spies never seen a call
- A consumer fixture (`type-tests/serverLocals.ts`) declares a `ServerLocals` key through the
  package name, as the README shows, and `check:exports` compiles it against the built declarations:
  the declared key is required and typed, also on `FastifyInstance`
- The test of the deprecated top-level `caseSensitive` option asserts the `FSTDEP022` warning it
  causes, now that the test run shows warnings
- `defaultRoutes.test.ts` is split into `defaultRoutes.test.ts` (routes, negotiation, 405s),
  `health.test.ts` (`/health`), and `auth.test.ts` (the auth hook)
- Tests read JSON bodies through `readJson(res, guard)`, which checks them with type guards
  (`isErrorBody`, `isMessageBody`, `isHealthBody`, built from `@darthcav/ts-utils/core` guards),
  instead of casting `res.json()`
- The main `@fastify/static` instance gets the path traversal tests the Swagger UI suite has. Both
  send the paths through a `getRaw()` helper, because `fetch` resolved `..` and `%2e%2e` before
  sending, so two of the three Swagger UI cases never reached the server
- New `app` suite for `createAppOptions()`, an `index` suite that lists the runtime exports of
  `src/index.ts`, and a `modules` suite that imports every module under `src/` except `start.ts`:
  Node's coverage only reports loaded modules, so `src/index.ts` was missing from the report, and a
  module no test imported would not have failed the 100% threshold
- New `openapi` suite that reads the served document (`/docs/json`) instead of the plugin options:
  its paths, shared schemas, security, and the routes of the caller, and a contract check that every
  documented operation answers one of its documented statuses
- Type-level assertions use `Assert` and `Equal` from `@darthcav/ts-utils/type-testing` instead of
  `asserttt`
- New `defaultErrorHandler` and `staticFiles` suites, and tests for the Boom messages, the issuer
  path prefix, the Swagger UI layout, the default asset folders, `NODE_ENV` in `/health` and in the
  docs default, health checks rejecting with a non-Error, 404s without a token check, and the listen
  failure of `createServer()`, and a server that answers `inject()` without listening. Coverage is
  100% and enforced
- Type-level tests (`types.test.ts`, `config.test.ts`) for the `ServerLocals` key check and
  `readonly` decorator, the optional fields of `AppConfig` and `ServerOptions`, and the `readonly`
  array parameters
- Auth edge cases: the `HEAD` route of a protected `GET` route and a protected `405` route answer
  `401` without a token, an unauthenticated request with an invalid body gets `401`, not `400`, a
  request no route matches gets a `404` without a token check, `createServer()` without
  `verifyToken` rejects `ready()` for a protected route, a plugin's route included, and `authPaths`
  covers plugin and prefixed routes and the OpenAPI document
- The verifier suite (`oidc.test.ts`) runs a mock OpenID Connect provider: discovery documents that
  fail, name another issuer, or lack a usable `jwks_uri`, an issuer with a trailing slash, the token
  types of several providers, and the 10-second retry delay

### CI

- `publish.yml`: the `verify` job derives the npm dist-tag and the image tags from the repository's
  `v*` tags, so a release takes `latest` (npm and image), `<major>.<minor>` and `<major>` only when
  it is the highest stable version they cover: an older release no longer repoints them, whichever
  run finishes last. A prerelease is published with the `next` dist-tag and an older version with
  `latest-<major>`, which npm 11 requires (it refused both without `--tag`)
- `tests.yml`: an `image` job builds the container image with Docker and with Podman on every pull
  request and push to `dev`, without pushing it, starts it with the README's health command until it
  is healthy, requests `/health` through the published port, and checks that the server doesn't run
  as root. A broken base image, `npm ci`, copy path or entrypoint now fails CI, not the release
- `tests.yml`: a `dev-image` job publishes the image of every push to `dev` to GHCR as
  `ghcr.io/darthcav/ts-http-server:dev`, once every other job has passed. Pull requests and manual
  runs never publish; releases keep their version tags and `latest`
- The workflows are checked: Biome checks the YAML of `.github/` (the workflows and
  `dependabot.yml`), and the `checks` job of `tests.yml` runs actionlint (expressions, job
  references, action inputs, and the `run:` scripts with shellcheck) from its author's Docker image,
  pinned by digest. CodeQL's default setup scans the code and the workflows
- `tests.yml`: the tests run on Ubuntu and Windows (macOS is dropped: its hosted runners lack
  capacity, so its jobs waited in the queue); on Ubuntu they run once, in the `Coverage` job,
  instead of in both that job and the test matrix; the `checks` job also runs the typecheck,
  `npm run doc`, and `npm run check:exports`; `.env.example` is no longer copied to `.env.local`
- `publish.yml`: a `verify` job checks that the tag matches the `package.json` version, is on
  `main`, and has a dated section in `CHANGELOG.md`, then runs the checks of `tests.yml` (lint,
  typecheck, `npm run doc`, the tests with the coverage threshold, and `check:exports`) before
  anything is published. The npm `publish` job runs in the `npm` environment, without the npm cache
  and with `--ignore-scripts`. The image build moved from `docker-publish.yml` into an `image` job
  of this workflow, so it waits for `verify` too. It builds, tags and pushes with the runner's
  Podman instead of `docker/login-action`, `docker/metadata-action` and `docker/build-push-action`,
  sets the OCI labels and the semver tags (only the version for a prerelease), and attests the build
  provenance with `actions/attest-build-provenance`, which BuildKit used to add. It also attests an
  SPDX SBOM of the image (the Alpine packages, Node.js and the npm packages), written by Syft and
  attested with `actions/attest`, and fails if the tags of a release were pushed with different
  digests, since the attestations name one
- `dependabot.yml`: the minor and patch updates of the runtime dependencies come in one
  `production-dependencies` PR, like the dev dependencies; a major update, and `bootstrap`, keep a
  PR of their own. The base image updates of the `docker` entry come in one `docker-dependencies` PR
- `gh-pages.yml`: the build job no longer runs `actions/configure-pages`, whose outputs TypeDoc
  doesn't use, so it needs no Pages permission; only the deploy job has `pages: write` and
  `id-token: write`
- `tests.yml` and `gh-pages.yml` can be run by hand (`workflow_dispatch`): CI on any branch, and a
  redeploy of the docs of `main`
- `sync-dev.yml`: merges `main` into `dev` through the GitHub merges API instead of opening and
  merging a PR, so it no longer needs the "Allow GitHub Actions to create and approve pull requests"
  setting. A `concurrency` group runs one sync at a time, so two merges into `dev` no longer race.
  It can be run by hand to retry a failed sync, and only its job may write to the repository
- All workflows: least-privilege permissions, no persisted checkout credentials,
  `npm ci --ignore-scripts`, and third-party actions pinned by commit SHA
- `tests.yml` cancels the older run of a branch or pull request (`concurrency`), drops the
  single-entry Node.js matrices and the unused `npm run build` of the test and coverage jobs (the
  tests import `src/`; `check:exports` still builds in the `checks` job), and `gh-pages.yml` drops
  it too. Every job has a `timeout-minutes`
- `tests.yml` is named `CI`, and its jobs `Lint, type-check and docs` (job id `checks`),
  `Test on windows-latest`, `Coverage`, `Container image (podman)`, `Container image (docker)` and
  `Publish the dev image to GHCR`. The job names are the status checks that branch rules can
  require: update a rule that requires the old names

### Documentation

- `AGENTS.md`: new agent instructions with the structure of ts-utils', updated to the current code;
  `CLAUDE.md` and `.github/copilot-instructions.md` now point to it
- `README.md`: the usage example closes the server through the `shutdown` option; documented where
  `defaultPlugins()` finds its assets and what `baseDir` replaces, the dotfiles default, and the
  container image; updated Getting Started and Project Structure
- `README.md`: new Configuration section for the environment variables, which `npm start` reads too
  (they were under Docker); headings for the assets and the 405 handler. Fixed: the image's app
  folder is `/home/<APP_USER>/app`, not `/app`
- JSDoc: `defaultRoutes` lists `OPTIONS /health` and the 406 of `/api/`; `createServer` lists the
  auth hook and how to listen; `createAuthHook` describes the `config.auth` check and the 401.
  `defaultPlugins` refers to `DefaultPluginsOptions` instead of repeating it (without `cors`), and
  inline comments that repeated the JSDoc are gone
- README: the runtime details of the `/health` report and how to protect it (`authPaths` or
  `AUTH_PATHS`, with the container health check caveat), and an Authentication section: `authPaths`,
  `config.auth`, `verifyToken`, `createOidcVerifier()` with the issuer and audience of several
  providers, and custom verifiers
- README: the Docker section becomes a Container image section, for Docker and Podman, with a
  Published images table (the release tags and `dev`), a Container health check section (the
  `--health-*` options of `podman run` and `docker run`) and a Podman Quadlet unit
  (`ts-http-server.container`) that runs the published image as a systemd service, instead of the
  Docker Compose example
- `README.md`: new Customizing the server section: the names of the default plugins and routes,
  replacing, adding and removing them, the defaults that depend on each other, `fastify-plugin` for
  plugins whose decorators and hooks the routes need, the limits of `decorators`, and where hooks,
  request decorators and the error and not-found handlers go. The JSDoc of `defaultRoutes` gives the
  route names
- `README.md`: the Configuration section shows how a server of your own reads the same variables
  with `readConfig()`, as the bundled server does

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
