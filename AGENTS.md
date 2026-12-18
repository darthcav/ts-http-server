# Agent Instructions for `@darthcav/ts-http-server`

A Fastify-based HTTP server library for Node.js `>=26`, also run as an application and published as
a container image.

Also follow the user's personal preferences in `~/.claude/CLAUDE.md` when that file exists; the
rules in this file take precedence for anything specific to this repository.

## Commands

- Use Node.js `>=26` and install dependencies with `npm install`.
- Build with `npm run build` (uses `tsconfig.build.json`, which leaves the tests out of `dist/`);
  clean generated output with `npm run clean`.
- Type-check with `npm run typecheck`.
- Lint with `npm run lint` (Biome, which also checks the YAML of `.github/`, plus Prettier for the
  `*.md` files); auto-fix with `npm run lint:fix`.
- Generate the API docs with `npm run doc`.
- Run the server with `npm start`, which runs `src/start.ts` directly, not `dist/`. `.env.example`
  lists the environment variables it reads for local development (`NODE_ENV` empty, so the
  development defaults), and the Configuration section of `README.md` documents them.
- Run the tests with `npm test`, coverage with `npm run test:coverage` (LCOV output:
  `npm run test:coverage:lcov`). Only `npm start` loads `.env.local` when it exists
  (`--env-file-if-exists`); it is optional. The test scripts don't, so they run as in CI, whatever
  `NODE_ENV` or `NODE_OPTIONS` the file sets.
- Run a single test file, optionally filtered by test name, with the same flags used by the repo:
  `node --test --test-reporter=spec --test-name-pattern="GET / → 200 text/html" src/__tests__/defaultRoutes.test.ts`
  (drop `--test-name-pattern` to run the whole file).
- Check the built package with `npm run check:exports` (see Checks below).
- Enable the Gitleaks pre-commit hook after cloning with
  `git config --local core.hooksPath .githooks` (see the README); it scans staged changes only.
- Bootstrap's CSS is vendored in `src/public/vendor/bootstrap/`, copied from the `bootstrap` dev
  dependency, so the package and the container image ship it without the dependency. After updating
  `bootstrap` (Dependabot opens a PR of its own for it), run `npm run vendor` and commit the copy:
  `src/__tests__/vendor.test.ts` fails until the copy matches the installed package.
- Deprecation warnings stay visible: `.env.example` and the package scripts don't set
  `--no-warnings`. A `DEP…` or `FSTDEP…` warning in the output of the tests or `npm start` is fixed,
  or asserted by the test that causes it on purpose (as the `caseSensitive` test of `auth.test.ts`
  does for `FSTDEP022`).

## Architecture

- An ESM TypeScript HTTP server library built on Fastify, also run as an application (`npm start`)
  and published as a container image. Source in `src/`, compiled to `dist/`. `src/index.ts` is the
  only entry point (the `"."` export of `package.json` and the TypeDoc entry point); `README.md`
  (Usage, Project Structure) documents what it exports.
- `createServer()` in `src/server.ts` is the composition root: it creates the Fastify instance from
  `defaultFastifyOptions(logger)` merged with the caller's `fastifyOptions` (an option set to
  `undefined` keeps the default), decorates `locals` and any extra decorators, registers
  `@fastify/accepts` and then the plugins and routes, installs the not-found handler
  (`notFoundHandler`, else one that throws a Boom 404) and the error handler (`errorHandler`, else
  `defaultErrorHandler`), the `onRoute` hook of `authPaths`, the auth hook as an `onRequest` hook
  (when `verifyToken` is given; else an `onRoute` hook that throws for a route with `config.auth`)
  and the logging hooks. It does not listen: the caller runs `fastify.listen()`.
- `src/defaults/` holds the defaults callers use or replace (`defaultFastifyOptions`,
  `defaultPlugins`, `defaultRoutes`, `defaultErrorHandler`); `src/hooks/` the access-log hooks
  (`logRequest`, `logResponse`) and `createAuthHook`; `src/handlers/` the 405 handler factory;
  `src/auth/oidc.ts` `createOidcVerifier`; `src/utils/` the helper functions shared across modules
  (`definePlugin`, which creates the plugin entries, is the only public one); `src/types.ts` the
  types several modules share. An option type lives next to its function (e.g. `ServerOptions` in
  `src/server.ts`), and `src/index.ts` re-exports it.
- `src/start.ts` is the application entry point (`npm start` and the container image): it reads the
  environment with `readConfig(env)` from `src/config.ts`, builds the server options with
  `createAppOptions(config, logger)` from `src/app.ts`, creates the server, and listens on
  `config.host` and `config.port`, inside the `launcher` of `main()` from `@darthcav/ts-utils`. Keep
  `src/start.ts` to that: wiring belongs in `src/app.ts`, which is tested, while `src/start.ts` is
  not. `src/config.ts` is pure: it neither reads `process.env` nor logs. Values that would make the
  server listen or authenticate other than intended throw, so the server fails closed; the `@throws`
  of `readConfig()` lists them. `createAppOptions()` turns `AppConfig.auth` into
  `createOidcVerifier()` and `authPaths`, which check the issuer and the `AUTH_PATHS` entries;
  `readConfig()` does not. `src/index.ts` re-exports `readConfig()` and its types, so the
  environment variables and the fields of `AppConfig` are public API (renaming one is a breaking
  change); `createAppOptions()` stays internal, since it puts this package's own `package.json` in
  the `locals`; `src/__tests__/index.test.ts` lists the runtime exports, so update it with the
  public API.
- Runtime assets live in `src/`: EJS views in `src/views/` (described in its `README.md`) and static
  files in `src/public/` (with the vendored Bootstrap CSS). The package publishes `dist/` and `src/`
  (excluding `src/__tests__`), so `defaultPlugins()` finds them from `dist/` too. The root `public/`
  folder is unrelated: it is the TypeDoc output.
- The container image is built from the `Containerfile`, which Docker
  (`docker build -f Containerfile .`) and Podman (`podman build .`) both build; keep it working with
  both, which the `image` job of `tests.yml` builds. Podman reads `.containerignore`, and Docker
  only `.dockerignore`, which the project doesn't have (`containerfile.test.ts` checks it: Podman
  would read `.containerignore` first, so a `.dockerignore` would apply to Docker alone); the
  `Containerfile` copies only the files it names, so both build the same image. The published images
  are built with Podman, in the OCI format (its default). That format has no health check, so the
  `Containerfile` has no `HEALTHCHECK` (`containerfile.test.ts` checks it): the README gives the
  run-time health check instead, and the `image` job runs that command against the image of each
  engine (`workflows.test.ts` keeps the two equal). It installs with
  `npm ci --omit=dev --ignore-scripts`, removes `src/__tests__` in the build stage (so the image
  never holds the tests, even for Docker, which ignores `.containerignore`), and runs `src/start.ts`
  directly, so code under `src/` (except `src/__tests__`) may use dev dependencies only through
  `import type`.
- Adding public API: export it by name from `src/index.ts`, with complete JSDoc, and document it in
  `README.md`.

## Git Workflow

### Branches

- **`main`** - production branch, kept in sync with published npm releases and container images. Do
  not commit directly; it only moves via a release merge from `dev` (see Releases below).
- **`dev`** - default working branch. Day-to-day commits, PRs, and Dependabot updates
  (`.github/dependabot.yml` targets `dev`, `interval: monthly`) land here first. The npm minor and
  patch updates come in two groups, `production-dependencies` and `dev-dependencies`; a major
  update, and `bootstrap`, get a PR of their own, except the major updates of `openapi-types`: it
  stays on the major version `@fastify/swagger` depends on, since another one installs a second copy
  whose `SchemaObject` the typecheck rejects. The `docker` entry updates the base image of the
  `Containerfile` (pinned by digest), except Node.js major updates, and the `github-actions` entry
  the actions. Dependabot alerts are on, so an advisory against a dependency is reported at once;
  Dependabot security updates stay off, because their PRs always target the default branch, `main`,
  which takes only release merges.
- **Always create a branch** before changing existing functionality: `feature/<feature-name>` for
  new features, `fix/<issue-description>` for bug fixes. These branches PR into `dev`.

### Releases

- **One unreleased section in `CHANGELOG.md`.** New entries go under `## [Unreleased]`. Once the
  next version is set in `package.json`, that heading becomes `## [X.Y.Z] - Unreleased` and the
  entries keep going there; the section gets its date when the version is tagged. Never keep a dated
  section for a version that has no tag, nor a second unreleased section.
- Cut manually, in this order:
    1. On `dev`: set the version in `package.json`/`package-lock.json`, and date the changelog
       section (`## [X.Y.Z] - YYYY-MM-DD`); the `verify` job of `publish.yml` fails without that
       dated section.
    2. Merge `dev` into `main` with a `Release vX.Y.Z` commit message.
    3. Tag that merge commit `vX.Y.Z`, and push `main` and the tag.
    4. Check that `publish.yml` passed: the npm package, the GHCR image tags, the image attestations
       (build provenance and SBOM), and the GitHub release.
    5. `sync-dev.yml` merges `main` back into `dev`; open the next `## [Unreleased]` section there.
- Pushing the tag publishes the package to npm and the container image to GHCR, and creates the
  GitHub release (`publish.yml`, see GitHub Workflows below) — real, public, irreversible actions,
  so don't tag/push a release without the user's explicit go-ahead.
- **Shared tags only move forward, so tags may be pushed in any order.** The `verify` job of
  `publish.yml` derives the npm dist-tag and the image tags from the repository's `v*` tags: a
  release takes npm's `latest` and the image tags `<major>.<minor>`, `<major>` and `latest` only
  when it is the highest stable version each of them covers. An older release gets the dist-tag
  `latest-<major>` (npm 11 refuses a version below `latest` without `--tag`) and only the shared
  image tags it is the highest of; a prerelease gets `next` and only its version tag. `publish.yml`
  has no `concurrency` group (its comment says why), and `workflows.test.ts` runs the derivation
  against sample tags.

### Commits

- **Commit incrementally** - small, focused commits that do one thing.
- **Use conventional commits**: `feat:` (new features), `fix:` (bug fixes), `docs:` (documentation),
  `refactor:` (code refactoring), `test:` (adding or updating tests), `chore:` (maintenance).
- **Write descriptive commit messages** with a summary line and bullet points for details.

## GitHub Workflows

- `tests.yml` runs on pushes to `dev`, on every PR, and by hand on any branch (`workflow_dispatch`):
  lint, actionlint (the workflows), typecheck, `npm run doc`, and `npm run check:exports` on Linux;
  the tests with coverage on Linux, uploaded to Codecov; the tests on Windows (no macOS: its runners
  lack capacity); and an `image` job that builds the `Containerfile` with Docker and with Podman,
  without pushing it, starts the container with the README's health command until it is healthy,
  requests `/health` through the published port, and checks the server doesn't run as root. On a
  push to `dev`, once every other job has passed, the `dev-image` job builds the image with Podman
  and pushes it to GHCR as the `dev` tag (OCI labels, no attestations). It is the only job of
  `tests.yml` with `packages: write`, and never runs for a pull request or by hand
  (`workflows.test.ts` checks it). The release tags are `publish.yml`'s. Linux runs the tests once,
  in the coverage job. The job `name`s are the status checks that branch protection or a ruleset may
  require: neither `main` nor `dev` requires any today, but once a rule does, update it whenever a
  job is renamed or removed, or the rule waits for a check that never runs.
- `publish.yml` runs on `v*` tags. Its `verify` job runs without any publish token: it fails unless
  the tag equals `v` + the `package.json` version, points to a commit on `main`, and has a dated
  section `## [X.Y.Z] - YYYY-MM-DD` in `CHANGELOG.md`, then runs the checks of the `checks` job of
  `tests.yml` (lint, typecheck, `npm run doc`, `npm run check:exports`; `workflows.test.ts` keeps
  the two in step) and `npm run test:coverage`. Three jobs then need it:
    - `publish` installs with `--ignore-scripts`, without the npm cache, in the `npm` environment
      (add required reviewers to that environment so each publish needs approval), and runs
      `npm publish --provenance --access public --ignore-scripts`.
    - `image` also needs `publish`, so it runs only after the `npm` environment's approval: it
      builds the `Containerfile` with the runner's Podman (no third-party actions), pushes the image
      to `ghcr.io/<owner>/<repo>` with the tags described under Releases (failing if a tag's push
      reports another digest than the first), and attests the image twice, both pushed to GHCR: its
      build provenance with `actions/attest-build-provenance`, and an SPDX SBOM with
      `actions/attest`. Syft writes the SBOM from an `oci-archive` of the image, before the registry
      login. The attestations read the registry credentials only from `~/.docker/config.json`
      (`podman login` writes them there through `REGISTRY_AUTH_FILE`).
    - `release` needs `image`, so the GitHub release appears only once the package and the image are
      published. It is the only job with `contents: write`, and creates the release of the tag with
      `gh release create --verify-tag`, the dated `CHANGELOG.md` section of the version as its
      notes, the Latest label only with npm's `latest` dist-tag, and the prerelease mark with
      `next`. A release that already exists, made by hand or by an earlier attempt, is left as it
      is. `src/__tests__/workflows.test.ts` checks that every job holding a publish or write
      credential waits for the `npm` environment's approval.
- `gh-pages.yml` builds the TypeDoc documentation and deploys it to GitHub Pages on every push to
  `main`, or by hand (`workflow_dispatch`) to redeploy it; the `github-pages` environment deploys
  only `main`. Its `build` job reads the repository only (no `actions/configure-pages`, whose
  outputs TypeDoc doesn't need); only `deploy` gets `pages: write` and `id-token: write`.
- `sync-dev.yml` runs on every push to `main`, or by hand (`workflow_dispatch`) to retry a failed
  sync: it merges `main` into `dev` server-side through the GitHub merges API so `dev` doesn't drift
  behind the release commit. It deliberately opens no PR, so `tests.yml` doesn't run for the sync (a
  PR that was merged right away made its `pull_request` CI run race the merge and fail); `main` was
  already tested on `dev`. On conflicts the workflow fails, and `main` has to be merged into `dev`
  locally. Its `concurrency` group runs one sync at a time; a newer push cancels a pending run,
  which loses nothing, since each run merges the current tip of `main`. Only its job gets
  `contents: write`.
- In workflows, reference the official `actions/*` actions by version tag (e.g.
  `actions/checkout@v7`) and third-party actions (`codecov/*`) by full commit SHA with a version
  comment (e.g. `codecov/codecov-action@<sha> # v7.1.1`). Install with `npm ci --ignore-scripts`,
  and set `persist-credentials: false` on checkouts. The actionlint step of `tests.yml` runs the
  author's Docker image (`docker://rhysd/actionlint`), and the SBOM step of `publish.yml` Syft's
  (`ghcr.io/anchore/syft`), by digest with a version comment: Dependabot doesn't see them, so update
  the version and digest by hand.
- CodeQL code scanning runs through the repository's default setup (Settings → Code security), not a
  workflow file: it scans the JavaScript/TypeScript code and the workflows (`actions`), and reports
  in the Security tab.

## Checks

### Before committing changes to `src/`, `scripts/`, `package.json`, or the tsconfigs

Run `npm run check:exports`. It builds the package, then runs `scripts/check-exports.ts`, which
fails when an export target is missing from `dist/` or the entry point cannot be imported by package
name. It also compiles the consumer fixtures in `type-tests/` against the built declarations:
`serverLocals.ts` declares `ServerLocals` keys by declaration merging through the package name, as
the README shows. They stay out of `src/`, so their augmentation does not reach the project's own
type tests. Tests and typecheck can't catch this, since they use `src/` directly; CI runs the check
too (`tests.yml` and `publish.yml`).

### Before merging or pushing

- **Run the checks**: `npm run lint`, `npm run typecheck`, `npm run doc`, and
  `npm run test:coverage`. The coverage run executes the whole test suite and fails below 100% line,
  branch, and function coverage of `src/` (excluding `src/__tests__`), so every new path needs a
  test. Do not skip coverage with comments: cover a defensive branch with a test of its observable
  result (as `health.test.ts` does for a failing `memoryUsage()`), or remove the branch if it cannot
  be reached. Node's runner reads only `/* node:coverage ignore next N */` and
  `/* node:coverage disable */`/`enable`, and silently ignores the `v8`, `c8`, and `istanbul` forms.
  Should an exception be unavoidable, use the `node:coverage` form on the fewest lines, with a
  comment giving the reason. Node only reports the modules a test loads, so
  `src/__tests__/modules.test.ts` imports every module under `src/` except `src/start.ts` (importing
  it would start the server and exit): a module no other test covers fails the run.
- **Update tests** — if the change adds, removes, or modifies user-visible features, add or update
  tests in `src/__tests__/` to cover the new behavior.
- **Update documentation** — for the same kind of change, update `README.md` (feature descriptions,
  routes, environment variables, usage examples, project structure), the route schemas in
  `src/defaults/routeSchemas.ts` when a route changes, the JSDoc, the Module Conventions below when
  one of their rules changes, and add an entry to the unreleased section of `CHANGELOG.md` (see
  Releases). Each kind of documentation has one job: the JSDoc holds the exact API behavior,
  `README.md` is the user guide, `src/views/README.md` describes the views and their context, this
  file holds the implementation rules and the project process, and `CHANGELOG.md` records the
  changes. Update the JSDoc and the README for a behavior change; don't copy their rules into this
  file.

## Cross-Platform

The tests run on Linux (with coverage) and Windows in CI (`tests.yml`). Don't add a macOS leg back:
GitHub's hosted macOS runners lack capacity, so the job waited in the queue and failed the workflow
most of the time. In `package.json` scripts, quote globs with escaped double quotes
(`\"src/**/*.test.ts\"`, not single quotes, which `cmd.exe` passes through literally). Instead of
POSIX-only commands (`rm -rf`, `mkdir -p`) or packages such as `shx` and `rimraf`, use
`node scripts/fs-utils.ts rm|mkdir <path>…` (as `clean` and `test:coverage:lcov` do), and for other
file operations Node built-ins via `node -e` with single-quoted JS strings (as `vendor` does). In
code and tests, build paths with `node:path` and temporary folders with `os.tmpdir()`.

## Code Style

- Node.js runs the TypeScript sources directly (type stripping), without a transpiler. Keep code
  erasable (`erasableSyntaxOnly` enforces it): ESM only, no enums, no runtime namespaces, no
  parameter properties.
- Use `.ts` extensions in relative imports (`allowImportingTsExtensions`) and `import type` for
  type-only imports (`verbatimModuleSyntax` enforces it).
- `isolatedDeclarations` is on: exported functions and constants need explicit return and value
  types. The compiler is also strict about `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`,
  and `noPropertyAccessFromIndexSignature` (use bracket access for index signatures).
- Declare the optional properties of option and result types as `key?: T`, never
  `key?: T | undefined`: an optional property is omitted, not set to `undefined`. To pass a value
  that may be `undefined`, build the object with `omitUndefined()` (`src/utils/omitUndefined.ts`,
  not exported), which drops the `undefined` properties, instead of conditional spreads. Still read
  optional properties with `??`, never with `in` or `Object.hasOwn`: a JavaScript caller can set one
  to `undefined`.
- Use `type` instead of `interface` whenever possible and not conflicting with TypeScript best
  practices.
- Give every exported function and type complete JSDoc; TypeDoc output is part of the package
  workflow.
- Formatting (indentation, line endings, semicolons, import order, block statements) is enforced by
  Biome, `.editorconfig`, and Prettier; run `npm run lint:fix` instead of formatting by hand.
- Name modules in camelCase after their main function (`src/defaults/defaultPlugins.ts`), after what
  a `create…` factory creates (`src/hooks/authHook.ts` for `createAuthHook`), or after their topic
  (`src/config.ts`, `src/auth/oidc.ts`). The main function of a module is its default export, except
  for the `create…` factories and `readConfig`, which are named exports; `src/index.ts` re-exports
  the public API by name.
- Prefer existing APIs (Node.js built-ins, Fastify, the plugins, `@hapi/boom`, `jose`,
  `@darthcav/ts-utils`) over hand-written equivalents, and narrow, typed code over casts: create
  plugin entries with `definePlugin()`, which checks the options against the plugin's own options
  type.

## Module Conventions

Each module's JSDoc is the source of truth for its behavior, and `README.md` documents it for users.
The rules below must not change by accident:

- `createServer()`:
    - Plugins, routes, and decorators are any iterables of `[name, value]` pairs (the defaults are
      `Map`s, so callers can get, replace or delete an entry by name), registered in order. They are
      read once, when `createServer()` is called (a one-shot iterator works; entries added later are
      not registered), and a name given twice throws. The names of the default plugins and routes
      are public API (the README lists them, and callers replace or delete entries by them):
      renaming one is a breaking change.
    - It always registers `@fastify/accepts` itself, before the `plugins`, since the error handler
      and the default routes negotiate with `request.accepts()`; `defaultPlugins()` leaves it out,
      and `plugins` that list it throw (Fastify would fail on the duplicate decorator).
    - The routes are added in a `fastify.after()` callback, once the plugins have loaded, so the
      plugins' `onRoute` hooks (per-route `helmet`, `decompress`, rate limiting) apply to them, and
      they stay in the root scope with its hooks and handlers. The callback is `async`: an error
      thrown in a synchronous one escapes avvio and `ready()` hangs until its timeout, while a
      rejection (a duplicate route, an `onRoute` hook that throws) rejects `ready()` at once.
    - With `verifyToken`, it registers `createAuthHook(verifyToken)` as an `onRequest` hook. Without
      it, an `onRoute` hook throws for any route that sets `config.auth`, plugin routes included, so
      `ready()` and `listen()` reject instead of serving a protected route unchecked.
    - `authPaths` (its matching rules are in the JSDoc of `ServerOptions.authPaths`) is applied by
      an `onRoute` hook that sets `config.auth`. The hook is added before the plugins load and
      before the missing-verifier hook, so plugin routes, the OpenAPI `transform` and that check all
      see the mark. `/api/*` also matches `/api` because a plugin's `/` route under that prefix gets
      one `onRoute` call, for `/api`, and its `/api/` twin shares those options. The letter case
      follows `routerOptions.caseSensitive`, then the deprecated top-level `caseSensitive`. An
      `onReady` hook rejects `ready()` for an entry that matched no route, else logs the protected
      URLs at `info`. No globs: keep the two forms.
    - It sets the not-found and error handlers once each, from `notFoundHandler` and `errorHandler`
      or the defaults: Fastify throws for a second not-found handler in the root scope and warns
      (`FSTWRN004`) about a second error handler, so callers can't replace them on the returned
      instance.
    - It caps the server's connections at `maxConnections` (default `10000`), so idle sockets cannot
      use up the file descriptors. It throws a `RangeError` for a value that is neither an integer
      from 1 nor `Infinity`: Node would drop every connection for `0` or a negative number and set
      no limit for `NaN`.
    - It never listens: the caller calls `fastify.listen()` (or `ready()` and `inject()` in tests),
      with a `host` that is not empty, since Node listens on every interface for an empty one
      (`readConfig()` turns an empty `HOST` into `localhost`). A failing `listen` rejects; in
      `src/start.ts` that rejects the `main()` launcher, so `main()` shuts down and exits with
      status `1`.
- `defaultFastifyOptions()`: proxy trust is off by default (`trustProxy: false`), and
  `requestTimeout` is 120 s (Fastify's `0` would turn off Node's limit, so stalled requests would
  never be closed). Fastify's own request logging is disabled through a `LogController` (not the
  deprecated top-level `disableRequestLogging`), so the `logRequest` (an `onRequest` hook,
  registered before the auth hook) and `logResponse` hooks are the access log. They log through
  `request.log`/`reply.log` to keep the request correlation, fall back to `-` for a missing
  `referer` or `user-agent`, and log `-` for a `request.ip` that is not a valid IP address. They log
  the URL through `logPath()` (a non-empty query becomes `?…`) and `Referer` through `logReferer()`
  (origin and path only), both in `src/utils/logUrl.ts`; don't log raw query strings.
- Log messages built from client or error text (the access log, request ID included,
  `defaultErrorHandler`) pass that text through `escapeLogText()` (`src/utils/escapeLogText.ts`, not
  exported): it escapes control characters and doubles `{`, `}` and `%`, which the
  `@logtape/fastify` adapter and LogTape would otherwise read as printf and template syntax
  (CWE-117).
- `defaultErrorHandler()`:
    - Boom errors answer with Boom's own payload and headers (`error.output.headers`, e.g.
      `WWW-Authenticate`, `Allow`, `Retry-After`); never copy `error.message` into the payload,
      since Boom replaces the message of 500 errors with a generic one. Set response headers of an
      error on the Boom error, not on the reply.
    - Other errors never expose their message or stack. The status is the error's own 4xx/5xx
      `statusCode` (set on Fastify's errors), else a 4xx/5xx status already set on the reply, else
      500; the body is that of a Boom error of that status without a message (the reason phrase, or
      Boom's generic message for 500).
    - The format follows content negotiation (HTML through `_error.ejs`, JSON, plain text),
      negotiated with `request.accepts()` (`src/utils/acceptedType.ts`, shared with
      `defaultRoutes()`), which `createServer()` always provides by registering `@fastify/accepts`.
      HTML needs `@fastify/view`. When the error page fails to render (or `@fastify/view` is
      missing), it logs the render error and answers in plain text: the render error names files and
      template lines, so it never reaches the client.
    - Every error response carries `Cache-Control: no-store`, as do `GET /api/` and `GET /health`
      (set in their handlers); the home page and static files keep their default caching.
- `defaultPlugins()`:
    - Its `nodeEnv` option, like the one of `defaultRoutes()`, defaults to `NODE_ENV` through
      `resolveNodeEnv()` (`src/utils/resolveNodeEnv.ts`); neither reads `process.env` otherwise.
      Test the environments through the option; `withNodeEnv()` is for the default only.
    - Swagger UI (`/docs`) and the OpenAPI document are off by default when `nodeEnv` is
      `production`; the `docs` option overrides that.
    - Every response carries `Permissions-Policy: camera=(), geolocation=(), microphone=()` (the
      `permissions-policy` entry of `defaultPlugins()`; Helmet sets none).
    - The global Helmet CSP stays strict: scripts, styles, and fonts from the server only (no CDN,
      no `'unsafe-inline'`), since the views load nothing from other origins and have no inline
      styles or scripts. Swagger UI gets its own CSP through the swagger-ui `staticCSP` option,
      scoped to `/docs`. `upgrade-insecure-requests` (a Helmet default) stays only when `nodeEnv` is
      `production`, which is expected to run behind TLS; elsewhere it would break the page assets
      over plain HTTP.
    - The default view context and the view data of the routes and the error handler, listed in
      `src/views/README.md`, are what the views of a `baseDir` rely on: change them together with
      that file.
    - `@fastify/compress` decompresses request bodies only on routes that set `decompress`
      (`globalDecompression: false`), and only `gzip` and `deflate`: `bodyLimit` does not bound the
      inflation work.
    - `@fastify/static` keeps its default `dotfiles: "ignore"`: a request for a dotfile in
      `src/public/` gets a 404 response.
    - The OpenAPI document is built by `@fastify/swagger` in dynamic mode from the route schemas
      (`src/defaults/routeSchemas.ts`), with `info.version` from `locals.pkg.version` and the `HEAD`
      routes. There is no YAML document to keep in sync: change a route's `schema` with the route.
      The schemas also serialize the responses, so a field missing from a response schema is dropped
      from the body (the `/health` check items list every `HealthCheckResult` field, and
      `observedValue` has no type). Object schemas are built with `objectSchema<T>()`, which fails
      the typecheck when their `properties` or `required` differ from the type `T`, so the type and
      its schema change together; `HEALTH_STATUSES` gives the schema `enum` and the worst status,
      and a type test keeps it equal to `HealthStatus`. The `Error` schema is Boom's payload
      (`statusCode`, `error`, `message`). `shareSchemas` moves the schemas the routes repeat to
      `components.schemas`, only where they are equal. `defaultPlugins()` and `defaultRoutes()` hand
      out `structuredClone()` copies of these module-level schemas, so a caller changing the options
      it got back cannot change other servers. The `transform` gives the operations of the routes
      that set `config.auth` (the same test as the auth hook) a `401` and the `bearerAuth` security
      requirement (`components.securitySchemes.bearerAuth`, an HTTP `bearer` scheme, is always
      present); the document has no global `security`. `openapi.test.ts` checks that every
      documented operation answers a documented status.
- `createAuthHook(verifyToken)` calls the verifier directly; there is no `verifyToken` decorator. It
  checks only the routes whose `request.routeOptions.config.auth` is set (the `FastifyContextConfig`
  augmentation in `src/types.ts`), so requests without a route (404s) are not checked, and the
  `HEAD` route of a protected `GET` is protected too (it copies a `config.auth` set on the route,
  and gets its own `onRoute` call for `authPaths`). The `Bearer` scheme matches in any letter case;
  the verifier gets the bare token, and is not called without one. It stores the claims the verifier
  returns as `request.tokenClaims` (`createServer()` decorates the requests with it, `undefined` by
  default) and fails closed: any value but an object, `true` from a JavaScript verifier included,
  answers 401. `createServer()` registers it as an `onRequest` hook, not `preHandler`, so the body
  of an unauthenticated request is never parsed, decompressed, or validated (it would get a `400`
  instead of `401`). A rejected request answers 401 with an RFC 6750 challenge set on the Boom
  error, without a realm: `Bearer` without bearer credentials, `Bearer error="invalid_token"` when a
  token was rejected.
- `createOidcVerifier({ issuer, audience, nodeEnv?, logger? })` (its behavior is in its JSDoc and
  that of `OidcVerifierOptions`): provider-neutral, so no Keycloak URL layout. It reads
  `<issuer>/.well-known/openid-configuration` on the first verification (one shared request), and
  requests its key set through the same `fetch` wrapper (jose's `customFetch`), which refuses any
  request to the provider for 10 seconds after a failure. The document's `jwks_uri` must use
  `https:` or the issuer's scheme. The issuer check looks for `?` and `#` in the string, not in
  `url.search` and `url.hash`, which drop an empty query or fragment. Tests pass `nodeEnv` rather
  than rely on `NODE_ENV`. With `logger`, `jose` errors whose code is in `TOKEN_ERRORS` (the token
  was rejected) log at `debug`, anything else (discovery, JWKS fetch or key set failures) at `warn`;
  never log the token.
- `src/start.ts`: shutdown goes through the `shutdown` option of `main()`, which closes the server
  once, flushes the logs, then exits; don't add `process.on("SIGINT" | "SIGTERM")` handlers next to
  it.

## Testing

- Use the built-in `node:test` runner and `node:assert/strict`, with `suite` and `test` instead of
  `describe` and `it`.
- Test files go in `src/__tests__/` with the `*.test.ts` suffix and are named after the module or
  feature they cover (e.g. `server.test.ts`, `defaultErrorHandler.test.ts`, `staticFiles.test.ts`).
- HTTP suites start real servers with `startServer()` from `src/__tests__/helpers.ts`: it creates
  the server with `createServer()`, listens on port `0` of `localhost`, so the system picks a free
  port, and returns `{ server, port, base }`. Don't hard-code ports; other servers a test needs
  (e.g. the mock OpenID Connect provider of `oidc.test.ts`) listen on `0` too. A suite that needs no
  socket can call `createServer()`, `await server.ready()`, and `server.inject()` instead.
- Read JSON bodies with `readJson(res, guard)` from `helpers.ts` instead of casting `res.json()`:
  the guards (`isErrorBody`, `isMessageBody`, `isHealthBody`, or one built with `shape()`) check the
  body at run time. A test that only compares the whole body with an exact value
  (`deepEqual(await res.json(), { … })`) needs no guard; one that reads fields of the body, or
  asserts less than all of it, does.
- Shared test helpers live in `src/__tests__/helpers.ts`; reuse them instead of redefining them per
  file: `startServer()` resolves once the server listens (never sleep instead), `testLocals()`
  returns a new `locals` with the test package metadata (write a fixture of your own only when the
  test is about other metadata), and `withNodeEnv()` runs a function with `NODE_ENV` set or unset,
  then restores it.
- To assert log output, call `captureLogs(records, lowestLevel)` from `helpers.ts`, which configures
  LogTape with a memory sink, give the server a `getLogger([...])` logger, read a record's text with
  `messageOf()`, and call `reset()` of `@logtape/logtape` after the suite. The lines then go through
  the `@logtape/fastify` adapter as in production; don't stub `FastifyBaseLogger` or mock logger
  methods.
- Tests import source files from `src/` directly; they do not test compiled output from `dist/` (the
  `check:exports` script covers the built entry point and the `type-tests/` consumer fixtures).
- To test `defaultPlugins()` against other files, pass a temporary `baseDir` (`mkdtempSync`) with
  its own `src/public/` or `src/views/`, as `staticFiles.test.ts` does.
- Type-level assertions use `Assert` and `Equal` from `@darthcav/ts-utils/type-testing`, declared as
  unused type aliases. They are checked by `npm run typecheck`, not by `npm test`, since Node.js
  strips types without checking them.
