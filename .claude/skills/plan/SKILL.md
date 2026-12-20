---
name: plan
description: Turns an idea or a request for something new into an approved written plan before anything is built - an interview in rounds where every question comes with a recommended answer and facts are looked up instead of asked, decisions written down as they're made, then a specification in docs/specs/ with acceptance criteria and small slices, built with the person or on its own with /build-spec. Use when someone wants a new feature, page, flow or integration, or anything that touches data, users, payments or an external service ("I want…", "add…", "we need…", "quiero que…", "añade…", "necesitamos…").
---

# Plan

Agree on what to build before building it. A good plan leaves no decision silently assumed, and its specification lets anyone check the result: the person who asked, a reviewer, or `/build-spec`, which builds it on its own from the specification alone.

## 1. Read first

Read `AGENTS.md`, `docs/SYSTEM.md`, `docs/bits/README.md`, `docs/DECISIONS.md`, any related spec in `docs/specs/`, and the code the request touches.

**Facts are your job, decisions are theirs.** Never ask what the code, the docs or the git history answer: look it up. For a big area, send read-only subagents to look things up and ask meanwhile the questions that don't depend on what they find.

## 2. Grill, in rounds

Map the request as a tree of decisions: each one opens the decisions that hang off it. The questions you can ask now are the ones whose prerequisites are already settled. Ask all of them in one round, numbered, each with your recommended answer and why, so the person can say "yes" or correct you:

```
**Q1 — <title>.** <the question, with the options when there are some>
→ I recommend: <answer>, because <what you found or why>.
```

Then wait. Each answer settles a branch and opens the next questions: work out the new ones and ask the next round. A question that depends on another one still open waits for a later round.

- **Business terms only.** Never ask the person to choose libraries or architecture: `AGENTS.md` decides. Cover, when relevant: who uses it and who must not be able to; what starts it and what should happen, step by step; what data it needs, where it comes from and how long it's kept; what happens when something fails, and who gets told; what's out of scope for now.
- **Push back** when an answer contradicts the code, `docs/DECISIONS.md` or the standard: say what you found and recommend the alternative.
- **Settle the words.** When a term is vague or means two things ("client": the company, or the person who buys?), propose one meaning and write it in the spec's "Words" section.
- **Write each decision down when it's made**, in the spec's draft (and in `docs/DECISIONS.md` when it reaches beyond this feature), not at the end: a plan interrupted halfway loses nothing.
- **"I don't know" is an answer to record, not to guess:** an open question, with who answers it.

Stop when there's nothing left to ask: every branch visited, nothing assumed, and you can describe what "done" looks like in a few sentences the person agrees with.

## 3. Check capabilities, recipes and security

Walk the checklist in `docs/specs/README.md`. Mark what this feature needs. Anything on the "When to stop" list in `AGENTS.md` (payments, personal data, permissions, infrastructure, integrations) goes under "Needs Itaca engineering" and is not built until an engineer agrees.

Itaca keeps recipes for features many clients ask for ([itaca-stacks, `docs/recipes/`](https://github.com/ITACA-TECHNOLOGIES/itaca-stacks/tree/main/docs/recipes), which `gh` reads): uploads, scheduled jobs, old URLs, a second language, roles and an admin area. When one fits, read it and copy its steps into the spec. **A feature that adds roles, staff or an admin area always follows [Roles, an admin area and a second factor](https://github.com/ITACA-TECHNOLOGIES/itaca-stacks/blob/main/docs/recipes/admin-and-two-factor.md):** every such account needs a second factor, checked on the server.

If the feature touches personal data, read `docs/PRIVACY.md` (its jurisdiction says which laws apply) and plan its rows there. If it touches sign-in, users, permissions, personal data, payments, files, external services or AI, run `/security` in **design** mode: the controls that apply and two to five ways someone could abuse it ("a customer changes the order ID and sees someone else's order"). They go in the spec's "Security" section and become tests.

## 4. Write the specification

Copy `docs/specs/_template.md` to `docs/specs/NNNN-short-name.md` (next free number) and fill it in. Write it for someone who wasn't in the conversation: `/build-spec` builds from it alone.

- Problem, goals, what's out of scope, and the words settled in step 2.
- User stories, most important first.
- Capabilities touched (from step 3) and bits created or changed (`docs/bits/`).
- Acceptance criteria in plain "When… then…" sentences that someone can check. Each one becomes a step of a bit's end-to-end test ("How we'll verify").
- Slices: each one small enough for a single pull request, useful on its own when possible, with what it's blocked by and the tests of the bits it creates or changes. Each slice has a state: `pending`; `engineering` when it needs Itaca engineering; `open` while a question it depends on has no answer.
- Open questions, each with who should answer it.

## 5. Get approval

Show a one-screen summary: what will be built, the slices, what's out of scope and anything that needs an engineer. Ask for approval. When approved, set `Status: Approved` with the date and `Approved by:` in the spec, and add the decisions it records to `docs/DECISIONS.md`.

Then ask how to build it:

- **Together, slice by slice** (step 6): the person sees each slice and can change course.
- **On its own, with `/build-spec`:** set `Mode: autonomous` and the `Branch:` in the spec. It builds every `pending` slice without stopping and ends with a local review. A slice on the "When to stop" list is built only if Itaca engineering approved the spec; otherwise it stays `engineering`.

## 6. Build slice by slice

For each slice, in order:

1. Create a branch `feat/<short-name>-<slice number>`.
2. Build it, inside the rules of `AGENTS.md`.
3. Create or update the bit files it touches in `docs/bits/` and their end-to-end tests in `e2e/`, from the acceptance criteria.
4. Check it with `/verify`, set the slice to `done` in the spec, and open its pull request (`AGENTS.md`, "Git & GitHub").

When the last slice is merged, set `Status: Done`. If something new changes the plan, update the spec first, tell the person and get their OK before continuing.

Adapted for Itaca from Matt Pocock's `grilling` and `domain-modeling`, and Anthropic's `write-spec`. See `../CREDITS.md`.
