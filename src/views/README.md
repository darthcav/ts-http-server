# Views directory

EJS views rendered by `@fastify/view`. `layout.ejs` holds the page skeleton (head, navbar, footer)
and gets the HTML of each view as `body`, so the views hold only their content:

- `index.ejs`: the home page (`GET /`).
- `_error.ejs`: the HTML error page of `defaultErrorHandler`.

Every view gets `pkg`, `docs`, and `production` (the default context), `header` (the page title),
and `menu_name` (the current menu entry); `index.ejs` shows the server's paths only outside
production; `_error.ejs` also gets `status`, `message`, and `uri`.

The pages load only files of `src/public/`: Bootstrap's CSS from `vendor/bootstrap/` (copied by
`npm run vendor`) and `js/color-mode.js`. That script applies the color mode, which follows the
system's light or dark mode by default, and runs the navbar's `#color-mode` button: it stays hidden
without JavaScript and cycles through auto, light, and dark, kept in `localStorage`.
