# NNNN — Feature name

- **Status:** Draft · Approved YYYY-MM-DD · Done YYYY-MM-DD
- **Requested by:**
- **Approved by:**
- **Mode:** together · autonomous (built with `/build-spec`)
- **Branch:** (autonomous only)

## Problem

Who has the problem, how often, and what it costs not to solve it. Two or three sentences.

## Words

- **term** — what it means here, when it could mean more than one thing.

## Goals

- What will be true when this is done (outcomes, not tasks).

## Out of scope

- What this deliberately won't do, and why.

## User stories

- As a …, I want … so that …

## Capabilities touched

From the checklist in `README.md`: only the areas this feature needs, and what it needs from each.

## Bits

- New: `area.action` — …
- Changed: `area.action` — …

## Security

From `/security` (design mode), when the feature touches sign-in, users, permissions, personal data, payments, files, external services or AI. Otherwise "Not needed".

- Controls that apply: `P0-02` …
- Abuse cases: "A … changes … and …" (each one becomes an end-to-end test).

## Acceptance criteria

- When …, then …

## How we'll verify

- Bit `area.action`: `e2e/area.action.e2e.ts` covers the criteria above (and the abuse cases).
- Accessibility: the screens it adds or changes pass `expectAccessible` in each state, and work with the keyboard only (`docs/ACCESSIBILITY.md`).
- What can only be checked by hand, and how.

## Slices

Each slice's state: `pending`, `done` (its bit and commit), `failed` (why), `open` (waiting on a question) or `engineering` (Itaca engineering builds it).

1. … (blocked by: —) — `pending`
2. … (blocked by: 1) — `pending`

## Open questions

- … — who should answer:

## Needs Itaca engineering

- Anything on the "When to stop" list in `AGENTS.md`, or "No".
