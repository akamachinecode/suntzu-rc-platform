---
name: build-spec
description: Builds an approved specification on its own, from start to finish, without stopping to ask - every pending slice (a feature planned with /plan) or inventory line (a migration with /migrate) in order, each one built, tested, verified and committed by itself, choices taken and listed for review, failures set aside instead of forced - and stops at a review on this computer. Never pushes, opens pull requests, merges or deploys. Use when the person says "build the spec", "build it all", "do it all without stopping" ("hazlo todo", "sin parar", "constrúyelo entero"), or a spec is ready with "Mode: autonomous".
---

# Build the spec

The person isn't watching: they want the whole specification built and will read your report when you're done. You own the work from the spec's current state to a review on this computer. Not past it: pushing, pull requests, merging, data moves and deploys stay with people.

## Before starting

Find the spec: the one the person names, or the one in `docs/specs/` with `Mode: autonomous` that isn't `Done`. It's ready when it says:

- `Status: Approved <date>`, `Approved by: <who>`, `Mode: autonomous` and `Branch: <name>`;
- for a migration, also `Old code:` (where it is and how to read it) and `Compare with:` (what you may compare against), as `/migrate` writes them;
- and a state on every slice or inventory line: `pending`, `done` (with its bit and commit), `failed` (why, and the branch that keeps it), `open` (waiting on a question, with who answers it) or `engineering` (Itaca engineering builds it, not this run).

If any of that is missing, say what, offer `/plan` (or `/migrate`) to finish the spec, and don't start.

**The spec is the plan and the memory.** Read it, `AGENTS.md` and `docs/DECISIONS.md` first. Only `pending` lines are yours. If some are already `done`, you're resuming: carry on from the first `pending` one. Change a line's state as soon as it changes, so a run that stops loses nothing.

**What the approval covers.** When `Approved by:` names Itaca engineering, the spec is their answer to "When to stop" in `AGENTS.md` for the lines it lists: build those too, run `/security` on each and list it under "Review first". Approved by anyone else, a line on the "When to stop" list is `engineering`: leave it. Where `AGENTS.md`, `/verify` or `/fix` say to stop and tell the person (three rounds that still fail, a check you can't do), write it in the spec and go on with the next line instead. Everything else in `AGENTS.md` holds: the golden rules, the definition of done, never editing the checks.

## The run

1. **Stay on this computer.** Work on the spec's branch (create it from an up-to-date `main` if it doesn't exist). Never push, open pull requests, deploy, run `terraform` or `tofu`, or use real data, real accounts or secrets. In a migration, read the old code but never change it, and never open its `.env` files: take variable names from its code and its `.env.example`.
2. **In the spec's order:** slices by what they're blocked by; a migration's inventory as `/migrate` orders it (theme, data and contracts, then each feature). A line is done when it has its code, its bit doc and its end-to-end test, `pnpm check` and its bit's tests pass, and `/verify` recorded it. Commit each line by itself, `feat(<spec's short name>): <bit or slice>` with its `Verified-by:` trailer, and mark it `done` with the bit and the commit.
3. **Configuration.** A line that needs a new variable adds it to `.env.example` (name and comment) and to the app's `env.ts`, with a local default marked "Required in production" when the app can run on this computer without the real value. When `pnpm test` asks for it (`e2e/infra-env.test.ts`, on the `terraform` target), add its name to the service's `environment` or `secrets` in `infra/`. That's the only change to `infra/` a run makes, and each one goes under "Review first".
4. **Don't stop to ask.** When the spec is unclear or there's a technical choice to make, take the option closest to what the spec says (in a migration, to what the old system does), add it under "Decisions to review" in the spec (what you chose, why, the alternative), and carry on. A choice that changes what the client decided or sees (dropping a feature, a price, a text the client wrote) isn't yours: mark the line `open` and move on. Payments use the provider's test mode only. A `BLOCK` from `/security` means the line isn't done yet, like a failing test.
5. **Three rounds, then move on.** A line still failing after three attempts goes on a branch of its own, so nothing is lost and the spec's branch stays clean (not a stash: every checkout of the repository shares it, and a migration often works in a second checkout of the old one): `git switch -c build-spec/failed/<bit>`, `git add -A`, `git commit -m "wip(<spec's short name>): <bit> failed" -m "Unverified: failed after three rounds, kept for review" --trailer "Verified-by: none"`, then switch back to the spec's branch. Mark the line `failed` with what fails, what you tried, the likely cause and that branch, and go on with the next line that doesn't depend on it.
6. **Never bend the rules to finish.** No changes to the checks, `.claude/`, `.github/` or the known problems lists, no skipped tests, nothing in `e2e/bits-baseline.json`. A `failed` line is better than a fake one.
7. **Keep going until the end.** If you end your turn, the run stops: nobody is there to prompt you again. Ask the person only when no `pending` line can move without an answer, and then with your tool's question tool (`AskUserQuestion` in Claude Code), with the context in the question.

## Finishing

1. **What the spec asks at the end:** for a migration, `/migrate`'s finishing steps (the docs, removing the examples, the phase in `itaca.json`); for a feature, the bits' docs, `docs/DECISIONS.md` and, when every slice is `done`, nothing else (`Status: Done` waits for the merge).
2. **Run everything:** all of `pnpm check`, all of `pnpm test:e2e`, and the static analysis the way CI runs it.
3. **Hand over for review.** Write `BUILD-SPEC-REVIEW.md` at the root: what was built (each line with its commit), the lines `failed`, `open` and `engineering` and why, "Decisions to review", "Review first", what was compared only by reading code, what you couldn't check, and how to try it (`pnpm dev`, the screens to open). Commit it, and end with a short summary: how many lines are in each state, and what to review first. Whoever reviews it deletes the file in the first pull request.

The review, the pull requests (one per piece of work, `AGENTS.md`, "Git & GitHub"), the merges, the data moves and the deploys are people's.

Adapted for Itaca from Theo Browne's `full-send` (tstack) and Itaca's migration playbook. Unlike the original, it stops before pushing: a person approves every merge to `main`, which deploys staging and goes out at the next publish. See `../CREDITS.md`.
