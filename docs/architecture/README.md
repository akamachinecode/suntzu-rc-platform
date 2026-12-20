# Architecture diagram

An interactive picture of what runs where, for both stages: the pieces, how a request travels, how a deploy goes. It's made from the project's own files, so it can't drift from them.

- **See it:** `pnpm docs:architecture`. It writes `architecture.json` (commit it) and draws `index.html` here (not committed). Open that file in a browser, or run `pnpm docs:architecture --open`.
- **Kept current:** `pnpm check` runs `pnpm check:architecture`, which fails when `architecture.json` isn't what the project's files say. The fix is `pnpm docs:architecture`, then commit the JSON.
- **What recipes add** to `infra/` (SES, scheduled jobs, file buckets) is drawn by itself: on a web-app in a row above the app, connected to it; where a stack has no room (the platforms, where the API's sides are all taken), on the "Also in infra/" card.
- **Made from:** `itaca.json` (the stack and the AWS region), `infra/<stage>.tfvars.json` (the stages and their addresses), the sizes in `infra/` (the containers' CPU, memory and count, the database's class, backups and Multi-AZ, the server's type and disk), `infra/cache.tf`, what recipes added to `infra/` (SES, schedules, file buckets: the "Also in infra/" card), and `views.json` below. It shows what the project's files say, not what is deployed in AWS right now. If a size moves somewhere the diagram can't read it, `pnpm check:architecture` says which setting it looked for.
- **The viewer's toolbar** (ROUTE, LENS, zoom) floats at the bottom right of the visible drawing. The stack keeps that corner of the drawing empty; on a drawing taller than the window it rides over the bottom edge while you scroll, so scroll to the end or zoom out.
- **Needs the network once:** it runs the Itaca stack's CLI at the project's version (`pnpm dlx create-itaca@<version>`); pnpm keeps it after the first run.

## Adding your own pieces

`views.json` is the project's: the stack never changes it. Add what the project has beyond the stack, like a payment provider, a webhook or a scheduled job, then run `pnpm docs:architecture`:

```json
{
  "components": [
    {
      "id": "stripe",
      "type": "external",
      "label": "Stripe",
      "sublabel": "payments",
      "brand": "stripe",
      "pos": [1540, 60],
      "size": [220, 80]
    }
  ],
  "connections": [
    {
      "id": "app-stripe",
      "from": "app",
      "to": "stripe",
      "label": "checkout",
      "fromSide": "top",
      "toSide": "top"
    }
  ],
  "views": [
    {
      "id": "payment",
      "label": "A payment",
      "focus": ["visitors", "cloudflare", "app", "stripe"],
      "note": "The card goes to Stripe; Stripe tells the app by webhook."
    }
  ],
  "cards": [{ "dot": "violet", "title": "Payments", "items": ["Stripe, keys in Parameter Store"] }]
}
```

(For a project with an app; a website has no `app` to connect from. On a web-app where recipes added pieces to `infra/`, the row above the app is theirs: put yours to the right of the drawing or below it.)

- **Pieces** (`components`) need an `id` no standard piece has (the standard ones are in `architecture.json`, under `components`), a `type` (`frontend`, `backend`, `database`, `cloud`, `security`, `messagebus` or `external`), a `label` and a place: `pos` [x, y] in the diagram's coordinates, in free space (below the others is always free; the drawing grows to fit) and `size` [180, 76] like the rest. A piece that overlaps another, or a connection that crosses another, fails and names it: move the piece to free space (outside the AWS frame is always free), or choose its connection's sides.
- **Connections** (`connections`) go `from` one piece `to` another. `fromSide` and `toSide` (`left`, `right`, `top`, `bottom`) choose the route, and `labelAt` [x, y], `labelDx` or `labelDy` move a `label` that sits on another one.
- **`brand`** only takes the marks the stack carries: `cloudflare`, `docker`, `github`, `github-actions`, `next-js`, `node-js`, `postgresql`, `react`, `stripe`, `terraform`, `typescript`.
- **Views** (`views`): the stack has up to 4 (2 for a website) and the page shows at most 5, so there is room for at least one. A view's `note` is at most 140 characters. More to say? Use a card.
