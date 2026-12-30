# Area re-check — areas 1–6 (`2026-12-30-full-site`, second pass)

**Scope:** Today (area 1), Studio brief (2), Office (3), Handoffs (4), Bookings (5), Enquiries (6)
**Target:** `preview/studio-desk-redesign` at `4fd5ebf7` (after the UI, performance, security, accounts, rollout and growth fix merges and the second-round commit)
**Mode:** Read-only source and test review. No app or test file was edited; this is the only file written. No browser, hosted Supabase, Resend or Google credential was used.

## 1. Method and checks actually run

- Read `web/docs/area-reviews/README.md` and notes `02-studio-brief.md` through `06-enquiries.md`.
- Compared `8973112d..4fd5ebf7` for `web/app/{page.tsx,today,brief,office,handoffs,bookings,book,booking,enquiries}`, `web/app/shell.tsx`, `web/app/auth-shell.tsx`, `web/lib/access.ts` and the related CSS, then read the current files.
- Ran focused unit tests: `brief`, `office`, `handoffs`, `booking-diary`, `booking`, `booking-source`, `enquiry-pipeline`, `quote-document`, `quote-send-state`, `quick-add`, `studio-feed` — **113 tests, 113 pass, 0 fail**.
- Not run here: full `npm test`, `npm run build`, Playwright/E2E (`tests/e2e/today.spec.ts`, `tests/e2e-signed-in/quiet-desk.spec.ts`, `mobile-shell.spec.ts` etc.), signed-in browser checks, any hosted mutation. The lead runs typecheck, `db:check` (169 migrations), full suite and build for this commit; those lead results are not restated as mine.

## 2. Changes since the area reviews that touch areas 1–6

| Change | Areas affected | Files read |
| --- | --- | --- |
| `AuthShell` split from `shell.tsx`; workspace CSS moved into `Shell`; font preload | 1–4, 6 (signed-in) and 5 (public) | `app/auth-shell.tsx`, `app/shell.tsx`, `app/layout.tsx`, `app/page.tsx` |
| Request-cached `requireMember`, `tourPendingFor` reuse, `after()` session touch | 1–6 | `lib/access.ts`, `lib/session-touch-schedule.ts` |
| Today selected task streams via Suspense; owner notice bar in Suspense | 1, 4 | `app/today/TodayScreen.tsx`, `app/shell.tsx` |
| Quick add, feed issue modal, document window moved to native `<dialog>` | 1, 4 | `app/quick-add/view.tsx`, `app/studio-feed.tsx`, `app/handoffs/document-window.tsx` |
| 12 px label floor and phone 44 px tap targets (links, `.quiet`, follow-up/notice controls, handoff/growth/templates close) | 2–6 | CSS diffs in `brief`, `office`, `handoffs`, `bookings`, `enquiries`, `studio.css` |
| Brief modal focuses heading instead of Close (UI-21) | 2 | `app/brief/view.tsx:429-436,1190` |
| `/book`: overlapping reads + Suspense + 2 s calendar timeout (perf), plus public metadata, visit details, source capture, hashed IP/email throttle, lead linkage, typed-value echo | 5 | `app/book/page.tsx`, `booking-form.tsx`, `actions.ts`, `layout.tsx`, `lib/booking-source.ts`, `lib/booking.ts` |
| `/booking/[token]`: native cancel confirmation dialog; `AuthShell` import fixed after merge | 5 | `app/booking/[token]/page.tsx`, `cancel-dialog.tsx`, `actions.ts` |
| Booking reschedule security fixture date-independent; bank-holiday/closure test added | 5 | `tests/security.test.ts`, `tests/booking.test.ts` (new test) |
| Session-gated inline RLS policies + approved documents/templates (second round) | 1–6 (all `Shell` reads) | `20261230178000_session_gate_policies.sql`, `tests/session-gate-db.test.ts` |
| F03 obligation alerts deep-link to `/enquiries?enquiry=<id>#response-panel` | 6 | `lib/notice-target.ts`, `app/enquiries/view.tsx:743` |

## 3. Area verdicts

| Area | Verdict | Score /10 | Main evidence |
| --- | --- | --- | --- |
| 1 Today | Pass, no regression found | **8** | See §4.1 |
| 2 Studio brief | Pass, improved (UI-21) | **8** | See §4.2 |
| 3 Office | Pass, no regression found | **9** | See §4.3 |
| 4 Handoffs | Pass, improved (native document dialog, labels) | **9** | See §4.4 |
| 5 Bookings (`/bookings`, `/book`, `/booking/[token]`) | Pass, improved; notes slightly stale | **8** | See §4.5 |
| 6 Enquiries | Pass, no regression found; F03 alert target added | **9** | See §4.6 |

Scores are local-review scores only. No area can score 10 without a signed-in browser pass and hosted round trips; those remain unverified, not failed.

## 4. Per-area findings

### 4.1 Area 1 — Today

- `app/page.tsx:25-54` still gates with `requireMember()`, keeps legacy work-queue params on `WorkScreen`, and passes `owner`, `email`, `viewer={uid}` to `Shell`. No prop or redirect regression.
- `TodayScreen` keeps one 9-item `Promise.all` for the main reads (`app/today/TodayScreen.tsx:154-165`). The selected task now streams through `SelectedTaskSheet` with a `SheetLoading` fallback that still carries `id="today-sheet"` (`:77-93, 303-309`). `SelectedTaskSheet` keeps the same `TaskReview` props and `/work?task=<id>#review` link; a missing task shows "Decision unavailable" with a `/work` link instead of an empty sheet (`:96-108`). Bundle load errors show the existing alert (`:122`).
- `Shell` now wraps `OwnerNoticeBar` in `<Suspense>` (`app/shell.tsx:67`), reuses the cached member read for the tour (`lib/access.ts:18-39`), and schedules session touch after the response. Workspace-only CSS loads with `Shell`; Today still receives it. Public/auth routes do not.
- Quick add (`app/quick-add/view.tsx`) and the studio feed issue modal (`app/studio-feed.tsx:82-95`) are always-mounted native `<dialog>` elements opened with `showModal()`, Escape handled, first field focused, focus returned to the trigger. `app/studio.css:853-865, 1115-1122` scopes the dialog and backdrop styles.
- No regression found in source. Not verified: streamed sheet focus/scroll behaviour and any E2E impact of the new Suspense fallback (`tests/e2e/today.spec.ts`, `tests/e2e-signed-in/quiet-desk.spec.ts`, `mobile-shell.spec.ts` were not run); signed-in Supabase rendering.
- Below 10 because: browser/E2E and live data unverified; `Shell` still performs its own `getClaims` lookup for pages that do not pass `email`/`viewer` (not a correctness issue).

### 4.2 Area 2 — Studio brief

- The note matches the code: `lib/brief.ts`, `app/brief/actions.ts`, `email-preview.ts`, `view.tsx`, `page.tsx` are present and `page.tsx` still owner-redirects after `requireMember()` and loads the brief, focus step, email preview and `?open` state.
- Second-round change verified: the modal now focuses `#brief-modal-title` (with `tabIndex={-1}`) instead of the Close button, and restores focus on close (`app/brief/view.tsx:429-436, 1190`). The dialog remains the custom `role="dialog" aria-modal="true"` pattern with its own Tab trap, Escape and backdrop handling.
- All figures/lists and modal actions are unchanged; the `role=dialog` email preview, incomplete-data refusal and owner-only actions remain as reviewed. `brief.test.ts` passes in the 113-test batch.
- No regression found. Residual gap: the phone tap-target rule added in round two covers `.text-link`, `button.quiet`, follow-up and notice controls, but Brief's text-style buttons `.figureAction` (`app/brief/brief.module.css:7`, padding 0) and `.miniButton` (`:12`, padding `2px 0`) have no phone media rule (`@media` blocks at `:82-91` do not size them). They are therefore likely under 44 px on phones. Source-verified, not browser-measured.
- Below 10 because: browser keyboard/modal run and hosted write actions are unverified; the two button classes above are a remaining phone-target gap; hard-coded hex colours remain in `brief.module.css` (style-token debt, not functional).

### 4.3 Area 3 — Office

- `app/office/page.tsx:1-30` still reads `studio_office_work()` and the open `studio_tasks` list in parallel with the caller's session, keeps the RPC-only and list-only failure split, and passes `work`, `openTasks`, `owner`, `now`, `unavailable`. Owner-only finance hiding stays in the RPC/RLS and `buildOfficeDesks`.
- No TypeScript or markup changes landed in `app/office/**` after the review; only `office.css` label sizes moved to the 12 px floor. `office.test.ts` passes in the 113-test batch.
- Session-gated RLS (`studio_members_self` live-session check) strengthens the staff/owner boundary the area relies on; `tests/session-gate-db.test.ts` (run by the lead, 26/26 focused including new tests) covers the gate.
- No regression found. Not verified: live create-task action (RLS insert, redirect), browser dialog focus/layout, staff vs owner live view.
- Below 10 because: setup/action round trips and responsive layout are unverified in a browser or hosted session; `office.css` is source-verified only.

### 4.4 Area 4 — Handoffs

- `app/handoffs/page.tsx:1-40` still loads handoffs, task previews and latest questions, separates task/question errors, and passes owner state; `view.tsx`, `panel.tsx`, `hop-dialog.tsx`, `handoff-form.tsx` and `actions.ts` are unchanged since the review.
- Second-round change verified: `DocumentWindow` (`app/handoffs/document-window.tsx:1-50`) is now a native `<dialog>` with `showModal()`, Escape via `onCancel`, backdrop close and focus return to the trigger; the heading gets focus. This replaces the old un-trapped overlay, matching `hop-dialog.tsx`.
- CSS: `handoffs.css` labels moved to 12 px and `.handoff-dialog-close` becomes 44×44 px at ≤680 px. `handoffs.test.ts` (15 tests) passes in the 113-test batch.
- No regression found. The Today handoff panel contract (`<HandoffPanel task handoffs owner />`) was not altered and `dashboard.tsx`/`TaskReview` still receive it from `SelectedTaskSheet`/`loadTaskReviewData`.
- Below 10 because: live RLS filtering, real send/redirect and browser dialog/clipboard behaviour are unverified; source and unit tests only.

### 4.5 Area 5 — Bookings (`/bookings`, `/book`, `/booking/[token]`)

- **`/bookings`:** `page.tsx` still loads bookings, booking/reschedule mail records and builds owner-only previews; `actions.ts` still gates queued email on `approve_email === 'yes'` (`:69, 284, 311`) and never sends directly; `view.tsx` still requires the approval checkbox beside the exact preview (`:150-151`). Only `bookings.module.css` changed (label sizes to 12 px). No regression.
- **`/book` (merged perf + growth):** `app/book/page.tsx` now reads `searchParams`, starts closures, diary and calendar reads concurrently, computes the diary window without waiting for closures, streams the form through `<Suspense>` with a loading panel, and keeps closures filtering, "diary unavailable", "calendar unavailable" and "no times" notices (`:47-111`). `VisitDetails` (`:19-39`) renders visit length, fee basis, format/location, 2-working-day response expectation, `/answers` link and `/privacy` link outside the Suspense boundary, so it shows even while slots load. `layout.tsx` sets public metadata and mounts the measurement beacon; the public classes still come from global `studio.css`/`quiet-desk.css` (`.panel`, `.form-grid`, `.project-facts`, `.notice`, `.text-link`, `.button` all verified present), so moving workspace CSS into `Shell` does not strip `/book` styles.
- **`/book` form echo + throttle:** `actions.ts:22-42` builds `values` and returns them on every error path via `fail(...)`; `booking-form.tsx:25-58` remounts the form keyed by the returned values and sets `defaultValue`/`defaultChecked`, keeping name, email, phone, kind, slot, notes and consent after a failed submit. Hidden UTM/campaign fields stay. `guardBooking` (`lib/booking-source.ts:16-23`) checks hashed IP and email buckets before any read/write/calendar call and returns the limit message. Source-verified; not browser-tested.
- **`/booking/[token]`:** uses `AuthShell` from `../../auth-shell` (merge conflict resolved correctly in `4fd5ebf7`), shows the unavailable-with-retry view on RPC error, keeps manage/expiry checks, and now wraps "Cancel booking" in `CancelBooking` (`cancel-dialog.tsx`): native `<dialog>` opened with `showModal()`, Escape closes, backdrop click closes, focus returns to the trigger, the confirm form posts the hidden token to the unchanged `cancelClientBooking` action with "Keep my booking" as the safe exit.
- **Tests/fixture:** `tests/booking.test.ts` includes the new bank-holiday/closure test (Christmas Day, Boxing Day substitute, weekend, New Year's Day and a closure date excluded; `slotIsAllowed` respects closures); `booking-diary.test.ts`, `booking.test.ts`, `booking-source.test.ts` pass. The date-dependent security test now uses a start two days ahead over 21 days (lead fix BQ-01) and passes in the focused 26/26 lead run.
- **Stale note:** `web/docs/area-reviews/05-bookings.md` still says the reschedule security test was changed to `bookingSlots(new Date(), 20)`. The current tree uses `bookingSlots(start, 21)` starting two days ahead (`tests/security.test.ts:474-479`). This is a note-text drift, not a code regression; recommend correcting the note when the next area summary is updated.
- Below 10 because: form echo depends on a remount-key pattern that is only source-verified; cancel dialog, streaming booking page and `/book` layout have not been browser-tested; live booking/calendar/email round trips remain blocked; `/book` measured 188.3 KB gzip-9 in the lead's budget script (passes the 200 KB ceiling but with little headroom).

### 4.6 Area 6 — Enquiries

- `app/enquiries/**` and `lib/enquiry-pipeline.ts` are unchanged since the review except `enquiries.module.css` label sizes moving to 12 px. `page.tsx` still resolves filters/panels/drawer state, strips owner-only fields for staff, splits error flags and computes F03/F09/F12 visibility with the session member.
- `actions.ts` still calls `upsertResponse`, persists the obligation with error handling, redirects to `#response-panel`, and the view has the `id="response-panel"` section (`app/enquiries/view.tsx:743`). Rollout's new `response_alert` notice target (`lib/notice-target.ts`) deep-links to `/enquiries?enquiry=<id>#response-panel`, matching that anchor; no broken target or signature change.
- Focused tests pass: `enquiry-pipeline`, `quote-document`, `quote-send-state` (inside the 113-test batch). The rollout agent's `rollout-fixes.test.ts` covers the F03 deadline pass; the lead reported the full suite green before this second-round commit and is re-running it at HEAD.
- No regression found. Not verified: live feed/pipeline/PDF/proposal round trips, modal focus/Escape stack and layout in a browser; staff vs owner live data.
- Below 10 because: hosted actions and browser interaction are unverified; phone targets on module-specific text buttons were not individually swept (only shared `.text-link`/`.quiet` rules added).

## 5. Regression summary

- **Code regressions found in areas 1–6: none.**
- **Note drift:** `web/docs/area-reviews/05-bookings.md` describes an obsolete slot-window fix (`bookingSlots(new Date(), 20)`); current code is the lead's date-independent fixture.
- **Residual local gap:** Brief `.figureAction`/`.miniButton` phone tap targets (source-verified likely below 44 px); module-specific text buttons in other areas were not exhaustively measured.
- **Unverified at this HEAD by this re-checker:** browser/E2E tests, signed-in hosted Supabase flows, Resend/Google round trips, full `npm test` and `npm run build` (lead is running them), plus the second-round migration's effect on every area's live RLS path (focused `session-gate-db` covers tasks/documents/templates/members).

## 6. What would move these areas to 10

1. Run the signed-in browser/E2E suites (`today`, `quiet-desk`, `mobile-shell`, `sign-in`, `shell`) and record viewport checks at 320/390/768/1440 px.
2. Add a phone-width rule for Brief `.figureAction`/`.miniButton` (and sweep other module text buttons) to reach 44 px targets.
3. Exercise `/book` error echo, the `/booking/[token]` cancel dialog and the `/bookings` approval dialogs in a real browser on staging.
4. Run the hosted round trips for Office new task, Handoffs send/RLS, Enquiries actions/PDF/queue, Brief queue/reply/message and Booking confirm/calendar.
5. Correct the stale sentence in `05-bookings.md`.
