---
name: upgrade
description: Brings the project to a newer version of the Itaca stack (create-itaca) while keeping everything the project changed - runs the upgrade, resolves what it reports, records known problems, proves it and delivers it in its own pull request. Use when an "Itaca stack … is available" issue appears, or for "upgrade the stack", "update to the latest Itaca templates" ("actualiza el stack", "pon el proyecto al día").
---

# Upgrade

The project gets what the Itaca stack improved since its version (`itaca.json`), and keeps everything it changed itself. An upgrade touches the checks, CI and the agents' instructions, so Itaca engineering reviews it. If the person isn't an engineer, say so before you start.

1. **Start clean.** `git switch main && git pull`, and `git status` shows nothing pending. Take the version from the issue (or `npm view create-itaca version`) and create the branch `chore/itaca-stack-<version>`.
2. **See it first.** `pnpm create itaca@<version> upgrade --dry-run` lists what would change. Always name the exact version: right after a release, `@latest` can still give the previous one.
3. **Run it.** `pnpm create itaca@<version> upgrade`. It generates the project with both versions (a few minutes), applies the difference, installs, formats and writes `ITACA-UPGRADE.md`. If it refuses (a stack or deploy target that no longer exists, a project on a newer version), stop and tell Itaca engineering what it said.
4. **Read `ITACA-UPGRADE.md` whole**, then follow its "Finish the upgrade" steps in order:
   - **Conflicts:** keep what the project meant and add what the stack changed. When the project's lines were a workaround for something the stack now does, take the stack's. When you can't tell which is right here, ask; never pick a side blindly. At the end, searching for `<<<<<<<` finds nothing.
   - **Files to decide on:** decide with the person and record each decision.
   - **What changed in the stack:** the steps of each version, oldest first.
5. **Make the checks pass:** `pnpm install`, `pnpm check`, `pnpm test:e2e`.
   - A check the notes call new fails on code from before the upgrade: fix it if it's quick and changes no behaviour (an `alt`, a label). Otherwise record it with `pnpm baseline:record`. Big fixes go in their own pull requests after this one, never in the upgrade.
   - A check that already existed fails: the upgrade broke something, most likely a conflict resolved wrong. Fix it.
   - Never weaken a check, edit the known problems lists by hand or skip a test. Three rounds, then stop (`AGENTS.md`).
6. **Record it** in `docs/DECISIONS.md`: from which version to which, what was resolved and how, how many known problems were recorded and the plan to work through them.
7. **Prove it and deliver it.** `/verify` (open the screens the upgrade touched, with the mouse and with the keyboard only), then `/ship`: a pull request titled `chore: Itaca stack <from> → <to>` that does nothing else. Its description has the summary and the decisions from `ITACA-UPGRADE.md`, the known problems recorded and what couldn't be checked. Delete `ITACA-UPGRADE.md` in it, and ask Itaca engineering to review.

Never upgrade with pending changes, add a feature to the upgrade's pull request, push to `main` or merge.

Itaca Technologies, on the update model of Copier and the "ratchet" of ESLint's bulk suppressions. See `../CREDITS.md`.
