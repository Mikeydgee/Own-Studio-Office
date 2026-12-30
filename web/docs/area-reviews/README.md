# Studio Desk area reviews — December 2026

Audit and improvement notes for areas 2 to 11 of the Own. Studio Desk area brief. Area 1 (Today) was completed separately and is not part of this set.

Branch: `improvement/studio-desk-areas` (one improvement branch, one worktree and branch per area, merged in order).

## Areas in this program

| # | Area | Route | Review note | Branch | Migration added |
| --- | --- | --- | --- | --- | --- |
| 2 | Studio brief | `/brief` | [02-studio-brief.md](02-studio-brief.md) | `improvement/02-studio-brief` | None |
| 3 | Office | `/office` | [03-office.md](03-office.md) | `improvement/03-office` | None |
| 4 | Handoffs | `/handoffs` and the Today task panel | [04-handoffs.md](04-handoffs.md) | `improvement/04-handoffs` | None |
| 5 | Bookings | `/bookings`, `/book`, `/booking/[token]` | [05-bookings.md](05-bookings.md) | `improvement/05-bookings` | None |
| 6 | Enquiries | `/enquiries` | [06-enquiries.md](06-enquiries.md) | `improvement/06-enquiries` | None |
| 7 | Questions | `/questions`, `/answers` | [07-questions.md](07-questions.md) | `improvement/07-questions` | None |
| 8 | Follow-ups | `/follow-ups` | [08-follow-ups.md](08-follow-ups.md) | `improvement/08-follow-ups` | None |
| 9 | Projects | `/projects`, `/projects/[id]`, `/projects/decisions`, `/client/[token]` | [09-projects.md](09-projects.md) | `improvement/09-projects` | None |
| 10 | Finance | `/finance` and the project costs panel | [10-finance.md](10-finance.md) | `improvement/10-finance` | `20261229100000_expense_receipt_link.sql` |
| 11 | Procurement | `/sourcing` and the public share link | [11-procurement.md](11-procurement.md) | `improvement/11-procurement` | `20261229120000_sourcing_order_decision_guard.sql` |

Each note records the audit findings, the changes and new ideas, shared-file edits, the exact checks run, what could not be checked, and the `web/README.md` wording now applied.
Later notes from the 30 December 2026 follow-up work: [12-growth.md](12-growth.md), [13-customers.md](13-customers.md), [14-knowledge.md](14-knowledge.md), [15-templates.md](15-templates.md), [16-own-site.md](16-own-site.md), [17-integrations.md](17-integrations.md), [18-accounts.md](18-accounts.md) and [19-rollout-reliability.md](19-rollout-reliability.md).


## Shared code and merge notes

- Each area worked in its own git worktree and branch, with its own installed `node_modules`, so builds and tests ran in parallel without touching the main checkout.
- Shared UI files were limited by ownership. Each area added new styles in its own CSS file or module (`brief.module.css`, `office.css`, `handoffs.css`, `bookings.module.css`, `enquiries.module.css`, `questions.module.css`, `followups.module.css`, `projects.module.css`, `finance.module.css`, `sourcing.module.css`) instead of editing `studio.css` or `business-loop.css`.
- `web/app/preview/page.tsx` was changed only for Studio brief and Questions parity, plus its existing fixtures. All other areas kept their props optional or reused existing props, so preview kept working without wider edits.
- Today's files (`web/app/dashboard.tsx`, `page.tsx`, `studio-actions.ts`, `mail-actions.ts`, `quick-add/*`) were not edited. Handoffs improved the Today task panel only through `web/app/handoffs/panel.tsx`, keeping the `HandoffPanel` prop contract.
- Projects owned `web/app/projects/*`. Finance and Procurement ran in parallel and did not edit project files; Projects used their existing read helpers to show real Procurement totals and owner-only Finance totals in the project panels.
- `web/tests/security.test.ts` had one shared edit: the Bookings stream fixed the date-dependent slot window in the reschedule security test (`bookingSlots(new Date(), 20)`); assertions are unchanged.
- All ten branches merged into `improvement/studio-desk-areas` without conflicts.

## Cross-area wiring checked

- Studio brief links to `/questions?question=<id>#waiting|#answered` and `/follow-ups?followup=<id>#due|#upcoming|#contacted`, and both pages now open that record. Brief question replies and follow-up messages use the existing owner-only RPCs and queue paths.
- Enquiries links to Today (`/?new=1&enquiry=<id>&reference=<ref>&lane=<lane>&assignee=pam#new-task`), `/projects/new?enquiry=<id>` (Projects prefills the source enquiry), `/follow-ups#due`, `/growth#pipeline`, and customer records.
- Projects links to Finance (`/finance?project=<id>`), Procurement (`/sourcing?project=<id>`), its source enquiry, Today tasks and the client portal. Finance keeps `?project=` through dialogs and actions; Procurement keeps the `#project-<id>` and `#item-<id>` anchors Finance links use.
- Procurement decision links use `/projects/<id>#decision-<decisionId>`; the Projects decision register provides those anchors at `#decisions` and `#decision-<id>`.
- Office links to Today (`/?task=<id>#review`), Projects and Handoffs, and new tasks revalidate Today and Office.

## Migrations to apply

Apply in numeric order after the existing migrations (latest before this work: `20261213100000_mailboxes.sql`):

1. `20261229100000_expense_receipt_link.sql` — adds `studio_expense_set_receipt` so an owner or the submitting member can add or fix an HTTPS receipt link on their own non-voided expense. Invoice dates, payment and void stay owner-only.
2. `20261229120000_sourcing_order_decision_guard.sql` — adds the `studio_sourcing_decision_guard` trigger that blocks ordering, delivering or installing an item until its linked client decision is approved.

## Production rollout and staging verification (30 December 2026)

- `improvement/studio-desk-areas` was merged into the production branch `preview/studio-desk-redesign` at `1fb3ddd6` and pushed. The follow-up fixes below were committed as `92c5b66e` and a booking-closure follow-up, pushed to the same branch and promoted to production at `https://own-studio-desk.vercel.app/`.
- Both migrations were applied to the staging Supabase project (`uxfiadudskvwpvwztozo`) and their migration-history versions match the filenames. The live schema now has `studio_expense_set_receipt` and the `studio_sourcing_decision_guard` trigger.
- Live verification used MFA-verified owner and staff sessions against staging with synthetic QA records (`example.com` accounts and the Resend test recipient `delivered@resend.dev`). No production customer data was changed.

### Failures found on live staging and fixed

1. **Bookings could not create or read client manage links.** Staging stores client tokens only as `manage_token_hash` without a plaintext `manage_token` column, while the branch wrote and read the plaintext column. Manage links, client cancel/reschedule, approval queueing and the booking API now read hash-first with plaintext fallback. A preview token is used exactly (hash stored on queue, verified with `sha256` match), a failed queue restores the previous token state, and API reschedules use the service-role `studio_booking_request_reschedule_by_id` RPC so an API change does not rotate the client link.
2. **Bookings offered closed days that the database then rejected.** Slots on `/book`, `/booking/[token]`, availability API, booking creation API and reschedule API now load `studio_booking_closures` when that table exists, exclude Sundays and England and Wales bank holidays, and pass the same closure list to every slot check. A fresh project without the optional closure table behaves as having no closure dates; other closure read errors fail closed. The earlier test failure (`invalid-slot` for a closed day while an open day worked) no longer occurs.
3. **Follow-ups dialog panels appeared to do nothing.** The open dialog kept stale local panel state after URL changes. The dialog and active panel now stay in React state synced with the URL and `popstate`, so Write a message, Back, Snooze, Back and Close all switch immediately while deep links still reopen the record.
4. **Projects registers failed when they had rows.** Page-size constants were exported from `'use client'` files and read by the server component. They now live in the server-safe `web/app/projects/project-limits.ts`.

### Live checks completed

- **Studio brief**: preview loaded, snapshot saved (`?notice=snapshot-saved`), weekly brief email queued in `studio_notifications` and reached `sent`; counts reflected the QA activity.
- **Office**: owner `?desk=pam` and `?desk=oscar` deep links worked, adding a task from the desk dialog created the task and queued its review email, and the new task opened in Today from the desk link. Staff saw only the three non-finance desks; `Justin Thyme`, `?desk=oscar` and its add dialog stayed hidden.
- **Handoffs**: completed chains rendered on `/handoffs`; `?hop=<id>` reopened the hop dialog and its Today link opened `/?task=<id>#review` with the task review. Staging had no open hop at test time, so resolving an open handoff live was not exercised.
- **Bookings**: owner confirm queued the exact approval email/outbox row and stored the hashed preview token; the manage link opened; the client requested a new time, the owner accepted it (booking moved to the requested slot, old link invalid, new manage link worked, outbox confirmation queued, reschedule task done); staff confirm was refused with the owner-only message while read-only details stayed available; owner cancellation queued the cancellation email and changed the status. Closed holiday slots are no longer offered, and an open-day reschedule was verified.
- **Enquiries**: only the honest empty read-only state could be checked because the enquiry feed is not connected on staging. The tabs linked to Questions, Follow-ups and Bookings.
- **Questions**: an owner answered and published a QA question; the answer appeared on the public `/answers` page and the outbox row was queued and reached `sent`. Staff were denied the page.
- **Follow-ups**: a recorded message queued in the outbox and reached `sent`, the follow-up changed to contacted, and panel switching plus `?followup=<id>#due` deep linking worked live. Staff were denied the page.
- **Projects**: the decision register loaded with rows after the page-size fix, showed the QA decision and `#decision-<id>` anchor, and the drawing-issues register loaded and recorded drawing issue `QA-DWG-001` with `?drawing=recorded#drawing-issue-<id>` and its anchor on the page. The owner recorded an approving outcome with evidence, and the Sourcing decision link landed at the decision anchor. Staff saw the owner-only message on the decision outcome panel.
- **Finance**: the receipt-link RPC saved an HTTPS link for the submitting member; invoice date, payment and status updates worked; `/finance?project=<id>` filtered correctly; staff saw only their own submissions and a direct owner-expense link returned `Expense not found`.
- **Procurement**: an order stayed blocked before decision approval (direct database update returned the trigger message) and unlocked after approval; the owner recorded the order reference, commitment and expected dates; the public share board `/sourcing/share/<token>` opened with both items and decision controls; `/sourcing?panel=share` showed the owner-only notice to staff.

## What could not be checked live

- Live website enquiry ingestion: staging has no `OWN_SOURCE_DATABASE_URL` connection, so the feed was empty and read-only.
- Google Calendar booking/project events: no Google connector is configured on staging, so real event creation, move, delete and repair were not exercised.
- Staging carries the upstream `studio_booking_closures` table and closure checks in the reschedule RPC; this branch's numbered migrations do not create that table (it exists on `origin/main` after this branch). The closure loader above handles its absence, but deploying this branch to a fresh database will not create owner closure dates until that upstream migration is applied.

## Verification on the combined branch

Run from `web/` on `improvement/studio-desk-areas` after all merges:

- `npm run typecheck` — pass.
- `npm test` — 351 tests, 351 pass, 0 fail.
- `npm run db:check` — pass (all migrations apply cleanly from scratch in PGlite, including the two new migrations).
- `npm run build` — pass; all routes compiled.
- Preview smoke test with `STUDIO_DEMO_ENABLED=true npx next dev` — HTTP 200 with no error marker on `/preview`, `/preview?view=brief` and `&open=email`, `?view=office` and `&desk=pam`, `?view=enquiries` and `&enquiry=sample-enquiry-home`, `?view=questions` and `&add=1`, `?view=follow-ups` and `&followup=…&panel=preview`, `?view=projects` and `&project=sample-residential`, `?view=growth`, `?view=integrations`, `?view=search`, `?view=customer` and the public `/answers`. The dev log had no errors.

## What was not checked here

- No live Supabase session, Resend key or Google connection was available, so real sign-in, row-policy enforcement against a hosted project, real server-action writes, PDF upload, email queueing/delivery, calendar repair and worker runs were not exercised end to end. These paths keep the existing RPCs, RLS and security tests; the new database rules have PGlite tests.
- No interactive browser click-through was done for dialog focus return, Back/forward history, clipboard fallbacks, keyboard order or narrow-screen layout. The pages were checked by typecheck, tests, production build and server-rendered preview HTML.
- Live routes for Handoffs, Bookings, Finance and Procurement have no sample view; they were checked by code review, focused tests, build and their security tests (where unchanged).
