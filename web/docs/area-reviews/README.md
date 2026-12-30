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
