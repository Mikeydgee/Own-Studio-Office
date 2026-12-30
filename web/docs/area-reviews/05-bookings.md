# Area review 05: Bookings

Route: `/bookings`, with the public `/book` page, the client `/booking/[token]` page and the booking API. Staff and owner; confirm, cancel, reschedule decisions and calendar repair stay owner-only.

## 1. Audit findings

- **What is buried:** `/bookings` was a flat list ordered by visit time. Pending requests, clients waiting on a reschedule decision, calendar sync failures and ordinary confirmed visits were mixed together, so the work that needed a person was buried between routine visits.
- **What confuses staff:** Staff saw the same page as the owner with every action hidden and no explanation of who could act. There was no per-booking "next step" or "waits on" line, only status labels and stacked forms.
- **Mixed outcomes:** Calendar sync state and email state were not shown per booking. Email outcome only appeared as a query-string notice after an action, so a booking confirmed while email was off looked identical to one with a queued email. The reschedule email state was not shown on the booking at all.
- **No confirmation or exact preview:** Confirm, cancel, accept and decline were plain buttons that queued the client email immediately. The owner could not read the client email before approving it, and Cancel had no confirmation step.
- **Calendar sync panel:** The old panel showed counts and a "Sync all" button, but did not say what specifically needed fixing or what a repair would do. Add-to-calendar links sat inline on every card, including states where the export was unavailable.
- **Modals and URL state:** Notes, contact details, export links and email history had no drawer or modal. Nothing kept the open booking in the URL, so refresh or Back lost the open view.
- **Empty, unavailable and no-calendar states:** With no records the page said "No bookings yet". When bookings failed to load, the empty message could appear beside the error. There was no honest "email state unavailable" state when email records could not be read.
- **Baseline security test failure:** `tests/security.test.ts` ("staff accept or decline one requested reschedule with a real calendar and mail outcome") failed on 29 December 2026 because `bookingSlots(new Date())` returns fewer than 19 slots late in the day inside the default 14-day window.

## 2. What changed and new ideas

- **Grouped diary:** Bookings are grouped in the order that needs a person first: Requests to confirm, Reschedules waiting for a decision, Calendar sync needs attention, Upcoming confirmed visits, then Cancelled and past visits for reference. Pure grouping lives in `buildBookingDiary` with counts for a jump nav.
- **Card actions and summaries:** Each card shows the time, service, status, contact, one short next-step sentence, who or what it waits on, and separate Calendar and Email outcome boxes with the failure reason and last attempt. Owner-only actions (Confirm, Cancel, Accept, Decline, Repair calendar) and Details & calendar are on the card; staff see the same state, the "Open task" link and a plain owner-only note.
- **Email outcome per booking:** The page reads the existing booking mail tasks and outbox rows. It shows queued, sending, sent, delivered, delayed, bounced, spam complaint and needs-attention states, plus "not queued yet" for pending requests and reschedule decisions. When email is not configured it says the booking still changes and no client email will be queued. If email records cannot be loaded it says so instead of guessing.
- **Accessible dialogs with URL state:** Native `<dialog>` modals (focus trap, Escape, backdrop click, focus return) open from `?booking=<id>&panel=<details|confirm|cancel|accept|decline|repair>` and `?panel=sync-all`. Details show contact, internal notes (marked internal), both outcomes, email history, studio task links and add-to-calendar links only when genuinely available.
- **Exact email previews and approval:** Confirm, cancel, accept and decline dialogs show the exact recipient, subject and body built by the same helpers the actions use, including the secure manage link. The owner must tick the approval checkbox before email is queued. The server actions queue email only when `approve_email=yes` is posted, and never queue on a calendar repair.
- **Calendar sync panel:** The panel lists what needs fixing (not connected vs missing/out-of-date events), what a repair will do, and a confirmed Sync all dialog listing each affected booking and its last attempt. It states that a repair never sends a client email and links the owner to Integrations when the calendar is not connected.
- **Honest empty and error states:** Loading failure shows an error and suppresses counts/groups; an empty diary shows one clear path to `/book`; mail read failure shows a banner and per-card "Email state unavailable".
- **Task integration:** Booking task, open reschedule task and mail tasks link straight to Today (`/?task=<id>#review`).
- **No migration needed:** No schema or RLS change was made; the page uses existing tables and the existing security-definer RPCs/actions.

## 3. Files added and changed

- Added `web/lib/booking-diary.ts` — pure grouping, mail/calendar state, next-step and waiter helpers, sync panel model, exact email preview builders and mail-key parsers.
- Added `web/lib/booking-server.ts` — server-only request origin and secure manage-link helper shared by the page and actions.
- Added `web/app/bookings/view.tsx` — client diary view, cards, native dialogs, email preview, approval checkbox and forms.
- Added `web/app/bookings/bookings.module.css` — diary, dialog and responsive styles (new styles only; shared CSS untouched).
- Added `web/tests/booking-diary.test.ts` — 13 focused tests.
- Changed `web/app/bookings/page.tsx` — fetches bookings, mail tasks/outbox records and reschedule tasks, builds the diary and owner-only previews, resolves open dialog URL state.
- Changed `web/app/bookings/actions.ts` — uses the shared manage-link helper, gates confirmation/cancellation/reschedule email on the approval checkbox, returns the owner to the updated booking (`?booking=<id>&panel=details&notice=…#booking-<id>`) after confirm, cancel, reschedule decision and calendar repair.
- Changed `web/tests/security.test.ts` — one test's slot window (see shared-file edits).

## 4. Shared-file edits

- `web/tests/security.test.ts`, test "staff accept or decline one requested reschedule with a real calendar and mail outcome": the slot fixture was widened to `bookingSlots(start, 21)` (two days ahead over 21 days) with a comment. The reschedule RPC accepts offered weekday 10:00/14:00 times inside 30 days, so the wider window always gives at least 19 future slots regardless of time of day, weekday or bank holiday, and the security assertions are unchanged. No other test in the file was edited.
- No edits to shared CSS (`studio.css`, `business-loop.css`), `preview/page.tsx`, `shell.tsx`, README, or other areas' files. No migrations were added.

## 5. Verification

Run in `.worktrees/05-bookings/web`:

- `npm run typecheck` — pass.
- `node --experimental-strip-types --test tests/booking-diary.test.ts tests/booking.test.ts tests/google-calendar.test.ts tests/booking-api.test.ts` — 45 tests, 45 pass, 0 fail (13 new diary tests).
- `node --experimental-strip-types --test --test-name-pattern="staff accept or decline" tests/security.test.ts` — 1 test, 1 pass.
- `npm run db:check` — 1 test, 1 pass.
- `npm run build` — pass.

## 6. What could not be checked

- No browser or visual pass was done: the worktree has no `.env.local` and no live Supabase/Resend/Google credentials. Dialog layout, focus order, responsive behaviour and real action redirects were checked by code and build only.
- No live booking, calendar repair, email queueing or Supabase round trip was exercised; mutation paths rely on the existing server actions/RPCs and the existing security tests.
- `STUDIO_DEMO_ENABLED=true npm run dev` was not run in this worktree (no `.env.local`), and there is no Bookings preview sample view.

## 7. Suggested `web/README.md` updates

In "Booking and calendar" (and the `/bookings` section if separate), add:

- `/bookings` groups the diary as Requests to confirm, Reschedules waiting for a decision, Calendar sync needs attention, then Upcoming confirmed visits (plus Cancelled and past visits). Each card shows the next step, who it waits on, and separate Calendar and Email outcomes.
- Owner actions (confirm, cancel, accept or decline a reschedule, repair calendar sync) open accessible dialogs. Confirm, cancel and reschedule dialogs show the exact client email (recipient, subject and body with the secure manage link) and require the owner to tick the exact-message approval box before the email is queued. With email not configured the booking still changes and the page says the email was not queued. A calendar repair never sends a client email.
- The calendar sync panel explains what needs fixing and what a repair will do. A repair creates, updates or removes the Google Calendar event; it needs the `calendar.events.owned` scope. Add-to-calendar (.ics, Google, Outlook) is offered only for a confirmed booking with a valid time.
- Staff can read the diary and open details/task links, but cannot confirm, cancel, decide a reschedule or repair the calendar.
