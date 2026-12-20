# NNNN — Feature name

- **Status:** Draft · Approved YYYY-MM-DD · Done YYYY-MM-DD
- **Requested by:**
- **Approved by:**

## Problem

Who has the problem, how often, and what it costs not to solve it. Two or three sentences.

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

- [ ] 1. … (blocked by: —)
- [ ] 2. … (blocked by: 1)

## Open questions

- … — who should answer:

## Needs Itaca engineering

- Anything on the "When to stop" list in `AGENTS.md`, or "No".
