# Migrate an old system

The old system keeps running until this one does everything it did, or everything it did that the client still wants. A migration takes weeks: it's a series of small pull requests, each one proven, never one big switch. If the person isn't an engineer, say so before you start: the cutover, the data move and the security audit are Itaca engineering's.

## Before anything is ported

1. **Fix the live system first.** A problem in the old system today (a form that relays spam, a bot check that's off, a leaked key) is fixed there, in its own pull request, before the migration starts. People use the old one for weeks yet.
2. **Inventory it**, with `/plan`: a spec `docs/specs/0001-migration.md` that lists every page, form, API endpoint, scheduled job, email, integration, data entity and role of the old system. Each one maps to the bit that will replace it, with its state (`pending`, or `engineering` when Itaca engineering builds it, or `open` while a question decides it), or goes under **"Approved differences"** (dropped or changed on purpose, with who approved it and when). Nothing is left out because it looked small. Order it the way it will be ported: theme, data and contracts, then each feature.
3. **Record it in `itaca.json`:** a `migration` block with `from` (what it was, and the commit you started from), `phase` (1 while the stack is only a shell, 2 while porting, 3 at parity), `spec` and `differences`: one sentence for each way this project differs from a new one, such as `legacy/` holding the old code until the cutover, or the old hosting until the switch. `pnpm test` checks the block (`e2e/migration.test.ts`).
4. **Fence the old code.** If it stays in the repository as the reference, it lives in `legacy/`, outside the pnpm workspace, TypeScript, lint and Tailwind. Nothing on the stack imports it.

**To port it on its own,** the spec also says `Mode: autonomous`, `Branch:`, `Old code:` (where the old code is and how to read it, with the commit it starts from) and `Compare with:` (the live site's public pages, read-only; a copy of the old system running on this computer with made-up configuration; or "reading the code only"). Then `/build-spec` ports every `pending` line up to a review on this computer. Itaca engineering approves such a spec, usually written with `onboard` in create-itaca's repository.

## Porting, one feature per pull request

5. **Theme first.** The brand's colours, fonts and radius as theme variables, and the shadcn/ui components the screens need. Never copy the old CSS: rebuild the look with the tokens. `e2e/contrast.test.ts` must pass.
6. **Data and contracts** (when the stack has them): tables in Drizzle with generated migrations, shared Zod schemas, and a written plan for moving the data, run by Itaca engineering. Never with a person's data on a laptop (golden rule 11). Public content (posts, pages, pictures) comes from an export, never from a live database; once the project is live, only the content it lists comes down from production (`docs/DATA.md`, where the stack has it).
7. **Then each feature, in the order of the inventory**, each in its own pull request:
   - the code, the way `AGENTS.md` says (an API route copies the example's: `@Bit()`, validated input, the ownership check);
   - its bit doc in `docs/bits/` with its `Screen:`, and its end-to-end test in the **same** pull request. With a screen, the test opens it and calls `expectAccessible(page)`; for someone's data, "another user can't";
   - the inventory line marked `done`, with the bit's name.

   **A feature that isn't ported yet has no bit doc.** It stays in the spec's inventory as `pending`. So `pnpm check:bits` stays green without known problems: `pnpm baseline:record` is for new stack versions, not migrations, and a migration never adds to `e2e/bits-baseline.json`.

8. **Prove each one** with `/verify`, used with the mouse and the keyboard, side by side with the old page: the same content, links, form fields, messages and addresses. Never send a form or sign in on the live old system. Run `/security` when it touches sign-in, users, personal data, payments or files.

## Finishing

9. **Docs:** `docs/SYSTEM.md`, `docs/PRIVACY.md` (the real personal data now), `docs/OPERATIONS.md` (with the known risks), the project sections of `AGENTS.md`, and `docs/DECISIONS.md` (what was rewritten, what was dropped, every new dependency). Add what the project has beyond the stack (a payment provider, a webhook, a scheduled job, another service) to `docs/architecture/views.json` and run `pnpm docs:architecture`.
10. **Remove the examples** that came with the stack (the `notes` bits, pages and routes) once real bits exist.
11. **Parity:** every line of the inventory is a bit or an approved difference, and `pnpm check` and `pnpm test:e2e` pass. Set `phase` to 3.
12. **Hand over to Itaca engineering** for the data move, a full security audit, and the cutover:
    - staging from `infra/`;
    - **the same inputs through both systems:** the same pages, the same form submissions, the same API calls, ideally a sample of real traffic with the personal data removed. Ignore differences that don't matter (whitespace, dates, IDs) and list the intended ones under "Approved differences". Any other difference is a bug or a breaking change to discuss;
    - the DNS switch, and the old system retired.

    Then `phase` goes to 4 and 5, and `differences` loses what's gone.

Each new `phase` is a milestone: once its pull request is merged, `/status` shows it on the project's page in Itaca's Notion.

Never delete the old system, its data or its hosting, never point the domain at the new one, and never move real data yourself.
