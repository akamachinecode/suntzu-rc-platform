# Accessibility

Everything in this project must work for people who use a keyboard instead of a mouse, a screen reader, zoom or a phone. The standard is **WCAG 2.2 level AA**. It is also what the law asks for in many cases: in the European Union, the European Accessibility Act (since June 2025) covers most online services sold to consumers, and public-sector sites have their own directive. Both use WCAG through the EN 301 549 standard.

## What is checked automatically

| Check                                                   | What it catches                                                                                                                                                     | Runs in                            |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| Lint (the `jsx-a11y` rules)                             | Images without `alt`, inputs without a label, clicks on things a keyboard can't reach, invalid ARIA                                                                 | `pnpm lint` (part of `pnpm check`) |
| Theme contrast (`e2e/contrast.test.ts`)                 | Text colours below 4.5:1 and a focus ring below 3:1, in light and dark mode                                                                                         | `pnpm test` (part of `pnpm check`) |
| Each bit's test (`expectAccessible` from `e2e/a11y.ts`) | axe on every screen and state the test reaches: contrast, labels, names, roles, headings, target sizes                                                              | `pnpm test:e2e`                    |
| Whole site (`e2e/accessibility.e2e.ts`)                 | Every page in the sitemap: axe, page language, title, description, one `<h1>`, a `<main>`, no sideways scrolling at 320px; the "Skip to content" link; the 404 page | `pnpm test:e2e`                    |

`pnpm check:bits` fails if a bit with a screen has no end-to-end test that calls `expectAccessible`. Automatic checks find about a third of the problems people actually hit. The rest needs a person (see "Checks by a person").

## Building accessible screens

- **Use the shadcn/ui components** the project has: they are built on Radix, which handles the keyboard and screen readers. Use HTML for what it is: `<button>` for actions, `<a href>` to go somewhere. Never a clickable `<div>`.
- **Headings:** one `<h1>` per page, then `<h2>`, `<h3>` in order. Don't pick a heading level for its size.
- **Forms:** every input has a visible `<Label>`. When a field is wrong, mark it (`aria-invalid`) and link it to its message (`aria-describedby`), as the example forms do. Announce the result in a `role="status"` element, or `role="alert"` for an error that needs attention now.
- **Images and icons:** `alt` says what the image shows (`alt=""` if it is only decoration). A button with only an icon needs `aria-label`.
- **Colour:** take colours from the theme only (`text-muted-foreground`, `bg-primary`); `pnpm test` checks their contrast. Never use colour alone to say something: an error also says it in words.
- **Keyboard:** everything works with Tab, Enter, Space and Escape, in reading order, with the focus ring visible. Never remove the focus outline or use a positive `tabindex`.
- **Targets:** buttons and links at least 24×24 pixels (the shadcn/ui sizes already are).
- **Motion:** big animations only with `motion-safe:`, so people who turn on "Reduce motion" don't get them.
- **Animations and the checks:** `expectAccessible` waits for CSS transitions and animations before it measures, so a fade isn't judged halfway. Animations driven by JavaScript (GSAP, Motion, anything on `requestAnimationFrame`) are invisible to that wait: wait for them in `e2e/a11y-settle.ts`, the project's own file (it has an example), or for one screen with `expectAccessible(page, { settle })`. Never edit `e2e/a11y.ts`, and don't turn animations off for every test (`reducedMotion: "reduce"`): the animated page is the one most people see.
- **Language:** the page language is `SITE.lang` (in `src/lib/site.ts`). Text in another language gets its own `lang` attribute.
- **Never install an accessibility "overlay"** (a widget or toolbar that promises to make the site compliant automatically). It doesn't fix the code, it often makes things worse for screen readers, and it doesn't protect against complaints.

## In the tests

Call `expectAccessible(page)` after each state a person can reach, not only after loading the page:

```ts
import { expectAccessible } from "./a11y";

await page.goto("/contact");
await expectAccessible(page); // the empty form
await page.getByRole("button", { name: "Send message" }).click();
await expectAccessible(page); // the form showing its errors
await expectAccessible(page, { include: '[role="dialog"]' }); // only an open dialog or menu
```

A bit with no screen of its own (an API endpoint, a webhook) says `Screen: none — <reason>` in its doc and `// a11y: none — <reason>` in its test, and `pnpm check:bits` reports it. A bit with a screen can't skip the check that way.

When a check fails, its message names the rule, the element and a link that explains the fix. Fix the page. Never exclude an element or switch a rule off to get green; if a rule seems wrong, ask Itaca engineering and record the decision in `docs/DECISIONS.md`.

## Known problems

A project that existed before these checks may have problems they find in code that was already there. The stack upgrade that brings the checks records those problems instead of stopping every build: what's on the lists doesn't fail, anything new does, and the lists only get shorter.

- `e2e/a11y-baseline.json`: per page and state, how many problems of each axe rule were already there, and the theme colour pairs below the contrast minimum.
- `eslint-suppressions.json` (next to each ESLint config): the lint problems that were already there, per file and rule.
- `e2e/bits-baseline.json`: the bits that had no end-to-end test with an accessibility check (`docs/bits/README.md`, "Known problems").

How they're kept:

- **Fix a known problem, then run `pnpm baseline:prune`** to take it off the list. If you don't, the checks fail with "well done: run `pnpm baseline:prune`", so a fixed problem can't come back unnoticed.
- `pnpm baseline:record` writes the lists from scratch. It only runs during a stack upgrade (while `ITACA-UPGRADE.md` exists), in the upgrade's own pull request. A problem in a new change is fixed, never recorded.
- Never edit the lists by hand. They're reviewed by Itaca engineering (`.github/CODEOWNERS`).
- Work through them by screen, most used first, and record the progress in `docs/DECISIONS.md`. A project with known problems doesn't meet WCAG 2.2 AA yet: say so in the accessibility statement below.

## Checks by a person

Before the first launch, whenever a new kind of screen appears (a form, a dialog, a table, a chart), and once a year with the security audit. About 15 minutes per screen:

1. **Keyboard only:** unplug the mouse. Tab reaches every control in a sensible order, you can always see where the focus is, Enter and Space work, Escape closes dialogs and menus, and focus never gets stuck.
2. **Screen reader:** VoiceOver on a Mac (Cmd+F5) or NVDA on Windows (free). Headings make sense as a list, every field reads its label and its error, every button says what it does.
3. **Zoom to 200% and 400%** (Cmd/Ctrl and +): nothing is cut off or overlaps, and you never scroll sideways to read.
4. **Phone:** text is readable without zooming, buttons are easy to tap, it works in both orientations.
5. **Content:** links say where they go ("See the prices", not "Click here"); videos have captions; documents are web pages rather than PDFs where possible.
6. **Reduced motion:** turn it on in the system settings; nothing big moves.

Record each review below.

| Date | Who | Screens | Result |
| ---- | --- | ------- | ------ |
|      |     |         |        |

## Accessibility statement

Services that fall under the European Accessibility Act must publish how they meet it, and public-sector sites must publish an accessibility statement. Before the first launch, ask Itaca engineering whether this project needs one (very small companies selling services are exempt). If it does, add an "Accessibility" page linked from the footer with: the standard (WCAG 2.2 AA), what doesn't meet it yet and when it will, how to report a problem (an email address answered by a person), and the date of the last review.
