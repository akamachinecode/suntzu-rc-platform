# notify.changes — Followers hear that an event moved or was cancelled

- **Trigger:** `pnpm notify` (every hour once deployed, spec 0004).
- **Who:** the platform.
- **Screen:** none — the hourly `notify` job; what people see is the email
- **Path:** `apps/api/src/notify.ts` → `sendAlerts` (`apps/api/src/notify/notify.ts`) → `sendMail`.
- **Data:** reads the last week of `changes` (dates, cancellations), `follows`, `rsvps`, `members`; writes `notifications` before each email.
- **Rules:** members who follow or go to the event, or follow its club or field, with change alerts on; one email per member and set of changes, never twice; "confirmed" and "held" aren't news. One-click unsubscribe (`POST /unsubscribe`).
- **Errors:** a send that fails is logged and its record removed, so the next run retries it; the other emails still go. A part of the run that fails (alerts, digest, reports, clean-up) doesn't stop the others; the command exits 1.
- **Test:** `e2e/notify.changes.e2e.ts` (a follower hears that the dates moved, in one email for the first and last day, and not again on the next run; people going and followers of the club and of the field hear it's cancelled; "confirmed" isn't news and a member with alerts off hears nothing; a member who follows straight after signing in, without opening My SunTzu RC, hears too (until 2026-11-18 they had no settings row, which the alerts join on, so they heard nothing; following or going now creates it))
- **Observe:** the `notify:` line printed by the command; `[Mail]` locally.
- **Status:** verified — 2026-11-18 (end-to-end test)
