---
name: status
description: Rewrites the project's "Estado del producto" on its page in Itaca's Notion from the repository - what it is, where it runs, its last deploy, what's pending and the next milestone - and records the milestone. Use after a milestone (a stack upgrade, a deploy to staging or production, a launch, an infrastructure or CI change, a blocker opened or resolved, a spec approved or finished, a meeting with decisions), after a Publish, when /migrate or a pull request's report asks for it, or for "update the project status", "actualiza el estado del proyecto".
---

# Status

The project's page in Itaca's Notion shows what the repository says, written by the repository, never by hand. This skill rewrites one section of that page whole, from what the repository shows today, and records the milestone that just happened. The nightly sync does the same every night, so the result is the same whoever writes it.

The contract (what this skill may write, what it never touches, when it skips) is Itaca's `docs/NOTION-STATUS.md` (https://github.com/ITACA-TECHNOLOGIES/itaca-stacks/blob/main/docs/NOTION-STATUS.md). If anything below disagrees with it, the contract rules: say so.

## 1. Can it write here? Otherwise skip, in one line

Read `notion` in `itaca.json`: `{ "workspace": "<workspace id>", "page": "<page id>" }`.

- Empty or missing `page`: say "Notion status skipped: itaca.json has no Notion page (ask Itaca for it)." and stop.
- Find the Notion connector whose workspace is `notion.workspace`: call each Notion connector's `notion-get-self` and compare its workspace ID, ignoring dashes and case (Notion gives `1d8b3c7a-2f4e-…`, `itaca.json` keeps 32 characters without dashes). None matches: say "Notion status skipped: no Notion connector for this project's workspace." and stop.

A skip is never a failure: whatever asked for it (`/migrate`, a pull request, a Publish) carries on.

## 2. Read the repository, only

- `itaca.json`: the stack, the deploy target, the version of the Itaca stack (`version`), the domain, and the `migration` block when there is one (its phase and differences say what still runs elsewhere and what's left).
- `git` and GitHub (`gh`): the repository's address, the open pull requests (and which carry the `staging` label), the releases Publish wrote (`release-<YYYY-MM-DD>-<n>`: production's last one, date and commit), the last runs of Publish (`publish.yml`) and Staging (`staging.yml`) with their result, and the last run of the release suite (`suite.yml`) on `main`: that's CI's state of `main` (`docs/DEPLOY.md`). A project mid-migration may still run the old site from elsewhere: the `migration` block says what.
- `infra/<stage>.tfvars.json`: the stages and their addresses.
- `docs/specs/`: each spec's status (approved, done). `docs/DECISIONS.md`: the latest entries. `ITACA-UPGRADE.md` and open issues labelled as blockers: what's blocking.

Nothing else: not the page itself, not other Notion pages, not chat history or notes. What the repository doesn't show is left out, not guessed; other writers of the Itaca OS record it, not this skill, and this skill never writes tasks.

## 3. Rewrite the section "Estado del producto"

On the project's page, the section starts at the heading `## Estado del producto` and ends at the first `---` divider after it, whatever heading comes next. Replace only that range: fetch the page, then replace the section's current text with the new one by search and replace (`notion-update-page`, `update_content`, in a few pieces when it's long), never the whole page (`replace_content`). If the new text is the same as what's there, write nothing. Everything outside it (the properties, the linked views, "Ficha anterior") stays as it is. If the page has no such heading, or no `---` after it, don't create one: say so and stop.

The section, in Spanish, in this order:

1. A gray callout with 🤖: "Generado desde el repo, no editar a mano." and "Actualizado el: <YYYY-MM-DD>".
2. **En una frase:** what the project is and where it stands, in one sentence.
3. A table **Qué | Cómo está**, these rows: Repositorio, Stack (stack, target and version of the Itaca stack), Dónde corre (AWS region, the hosting), Producción (address and state), Staging (address and state: "dormido" when `.github/workflows/staging-sleep.yml` put it to sleep and no staging deploy has run since; "borrado" when `.github/workflows/staging-off.yml` deleted it and no staging deploy has run since; or "no tiene"), CI (the release suite on `main`), Último despliegue (stage, date, commit, and the release for production), Pull requests abiertas (how many, with their titles).
4. **Lo que ya funciona** (optional): a few bullets from what the repository shows working (the bits marked verified in `docs/bits/README.md`, the specs done), with their pull requests.
5. **Pendientes, y a quién le tocan**: a table **Pendiente | Le toca a | Estado** from the repository's own lists (the open blockers, the specs not done, what `ITACA-UPGRADE.md` says is left). "Le toca a" only when the repository names someone; otherwise "sin asignar".
6. **Próximo hito:** one line: the next spec slice, the release or the deploy the repository shows as coming.

## 4. The properties it may write

On the project's row in Proyectos, only:

- **Repo:** `https://github.com/<org>/<repo>`.
- **Versión del stack:** `version` from `itaca.json` (for example `0.15.0`).
- **Última revisión:** today.

Never `Estado`, `Prioridad`, `Lo siguiente que pesa`, `Próxima fecha` or `Propuesta: archivar`: they are the owner's. When the repository suggests a change to one of them (a launch done, the next date), propose it in your reply and leave it.

## 5. Record the milestone in Hitos

One row per milestone, in Hitos:

- **Nombre:** what happened, short ("Deploy a producción de la versión 1.4").
- **Proyecto:** the project's page. **Fecha:** when it happened. **Fuente:** `Repo`.
- **Tipo:** one of Versión o actualización del stack, Deploy a staging, Deploy a producción, Lanzamiento, Cambio de infra o CI, Bloqueo abierto, Bloqueo resuelto, Spec aprobada, Spec terminada, Reunión con decisiones, Fase o entrega.
- **Estado:** Hecho (it happened), Planificado (the repository says it's coming) or Retrasado (planned and its date passed).
- **Enlace:** the proof, and the key that stops duplicates: the release (each Publish writes one) or tag, the deploy's workflow run, the pull request, or the spec file on GitHub.

**Before adding, look for a row with the same Enlace.** If there is one, update its Estado (Planificado → Hecho or Retrasado) and nothing else; never add a second row. One Enlace is one milestone: when two milestones come from the same proof (the start and the planned end of a trial, both in one pull request), the second one's Enlace adds a fragment that names it (`…/pull/72#fin-de-la-prueba`). Never delete or archive a row, and never change one you didn't create beyond its Estado.

## 6. When the page and the repository disagree

On a field this skill writes, the repository wins: write it. On anything else (a property the owner keeps, a task, another section), if the page says something the repository contradicts, change nothing: tell the person both versions, where each comes from, and that the owner decides.

## Report

Say what you wrote (the section, the properties, the milestone added or updated), with the page's link, what you proposed for the owner's fields, and any contradiction you found. Or the one-line reason you skipped.

Never write anywhere else in Notion, never create a page or database, and never delete or archive anything.

Itaca Technologies, for the Itaca OS (the company's information system: each kind of information has one source). See `../CREDITS.md`.
