# Views directory

EJS views rendered by `@fastify/view`. `layout.ejs` holds the page skeleton (head, navbar, footer)
and gets the HTML of each view as `body`, so the views hold only their content:

- `index.ejs`: the home page (`GET /`).
- `_error.ejs`: the HTML error page of `defaultErrorHandler`.
- `partials/color-mode-icons.ejs`: the icons of the color mode button, included by `layout.ejs`.

Every view gets, from the default context of `defaultPlugins`:

- `pkg`: `locals.pkg`, an empty object when unset.
- `docs`: whether Swagger UI (`/docs`) is served.
- `production`: `true` when the `nodeEnv` option of `defaultPlugins` (`NODE_ENV` by default) is
  `production`. `index.ejs` then leaves out the Node.js binary path and the working directory.
- `menu`: the navbar entries: Home, and API docs when `docs` is set.

Each view also gets `header` (the page title) and `menu_name` (the current entry of `menu`);
`_error.ejs` also gets `status`, `message`, and `uri`.

With a `baseDir` whose `views/` folder has no `layout.ejs`, each view renders a whole page.

The pages load only files of `src/public/`: Bootstrap's CSS from `vendor/bootstrap/` (copied by
`npm run vendor`) and `js/color-mode.js`. That script applies the color mode, which follows the
system's light or dark mode by default, and runs the navbar's `#color-mode` button: it stays hidden
without JavaScript and cycles through auto, light, and dark, kept in `localStorage`.
