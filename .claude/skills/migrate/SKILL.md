---
name: migrate
description: Brings the project onto the current Itaca stack without losing anything - either an old site or app built with something else (PHP, WordPress, another framework, Vercel, Amplify, a prototype), moved feature by feature with an inventory, a bit and a test for each feature and a parity check, or a newer version of the Itaca stack (create-itaca), applied while keeping everything the project changed. Use for "migrate the old site", "move X onto the stack", "replace the old system", an "Itaca stack … is available" issue, "upgrade the stack" ("migra la web", "pasa la app al stack", "actualiza el stack", "pon el proyecto al día").
---

# Migrate

One goal, two kinds of migration: the project on the current Itaca stack, with nothing lost on the way. Itaca engineering reviews both; if the person isn't an engineer, say so before you start.

Decide which one it is, then open that file and follow it:

| The project…                                                                                                                         | Follow                                          | Takes                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- | ----------------------------------------------------------------------------- |
| Is on the stack (`itaca.json`) and a newer version is out: an "Itaca stack … is available" issue, or `npm view create-itaca version` | [stack-version.md](references/stack-version.md) | One pull request that does nothing else                                       |
| Replaces an old system: another codebase, `legacy/`, the old hosting, or a `migration` block in `itaca.json` below phase 3           | [old-system.md](references/old-system.md)       | Weeks of small pull requests, or `/build-spec` once its inventory is approved |

Both at once (a migration under way and a new stack version): the new version first, in its own pull request, then the migration carries on.

Never delete the old system, its data or its hosting, point a domain anywhere, move real data, push to `main` or merge.

Itaca Technologies, from its migration playbook, on the update model of Copier and the "ratchet" of ESLint's bulk suppressions, with the parallel run of Theo Browne's `modernize`. See `../CREDITS.md`.
