# Delivery plan — remaining items after 30 December 2026 audit

**Branch:** `preview/studio-desk-redesign` (working tree with local P3 polish
and the out-of-scope request flow; those changes are uncommitted at the time
of writing)
**Use:** every item is either an owner/hosted action (**O**) or optional code
polish (**C**). None blocks using the preview branch for inspection.

## Owner / hosted actions

| ID | Priority | Action | Done when |
| --- | --- | --- | --- |
| O-01 | P1 | Apply the 30 candidate migrations (the 29 from the re-audit plus `20261230180000_out_of_scope_proposals.sql`) to the target Supabase project (or record explicit waivers), then run `node ops/verify-release.mjs` and sign off the release manifest. Applied migration history and promoted fields stay untouched until now. | `verify-release` reports no `unapplied_migration` and a recorded sign-off. |
| O-02 | P1 | Confirm Vercel plan (commercial use permitted), function region vs Supabase region, scheduler (pg_cron calls `/api/cron` every 12 minutes and `/api/digest` 07:00/08:00 UTC), branch protection / Deployment Checks, and that Production secrets exist only in Production; revoke and rotate any credential that was ever visible to preview deployments. | Settings screenshots/notes with date; rotated keys recorded. |
| O-03 | P1 | Put an external uptime monitor on `/api/health` (1–5 min) with owner alerts; send a test alert; record the date and result in `web/docs/runbooks/incident-response.md` and `performance-and-alerting.md`. | Test alert received; dated record written. |
| O-04 | P1 | Run a hosted Supabase backup/PITR restore into a scratch project, time it against the 4-hour RTO, smoke-check sign-in and a staging booking, and record it in `web/docs/runbooks/backup-restore.md`. | Dated drill row with recovery point, duration, result. |
| O-05 | P2 | Run a synthetic security alert (violation/account event) and confirm the owner alert bar / notification fires; record in `incident-response.md`. | Dated alert-path row. |
| O-06 | P2 | Signed-in browser pass: `/accounts` (add/queue/park/unpark/delete/grant/revoke/preview), `/book` error value echo, `/booking/[token]` cancel confirm, sign-in verify/retry on both pages, client unavailable-with-retry, keyboard/screen-reader on new native dialogs, 320/390/768/1440 px widths, 200% zoom and reduced motion; record contrast measurements for new module colours. | Written pass/fail per route and viewport; defects fixed or logged. |
| O-07 | P2 | Record hosted baseline: TTFB on `/sign-in`, `/book`, owner `/`; Core Web Vitals from the Integrations web-measurement panel after real traffic; cron durations from worker runs; confirm budgets in `performance-and-alerting.md`. | Baseline table filled with dates and numbers. |
| O-08 | P2 | Owner sign-off on: public pricing/fee wording on `/book` and `/answers`; `/privacy` notice text and measurement approach (aggregate opt-out vs opt-in consent); crawl policy (`web/docs/crawl-policy.md`, sitemap URLs); retention window for `studio_security_events` (suggested 365 days) and monthly `studio_prune_auth_session_meta(90)` schedule; F26 aftercare enablement after its gated checks. | Decisions recorded in the relevant doc/runbook. |
| O-09 | P3 | Confirm real round trips on staging: booking → enquiry snapshot + Growth lead + F28 consultation; queued approved email send via Resend; Google Calendar create/move; passkey registration/sign-in. | Short dated staging record. |

## Optional code polish (P3 unless noted)

| ID | Area | Item | Source | Status 30 Dec 2026 |
| --- | --- | --- | --- | --- |
| C-01 | Backend | Account email replay returns "email-invalid" instead of "already queued"; response alert is queued after notified timestamp (failure window); F24 invoice VAT uses latest rather than accepted basis version. | Backend re-audit R2, R4, R6 | **Done (local).** `accountNotices['email-queued']` added; `queueAccountEmail` detects an existing `account-mail:<request>` task and redirects `email-queued`; F24 invoice VAT uses `basisForQuote` at the accepted `quote_version`; response alerts are bulk-upserted first (`ignoreDuplicates`) and obligations upserted after, so a failed alert leaves the threshold unset for the next run. Tests: `accounts.test.ts`, `rollout-fixes.test.ts` (F24 accepted basis, failed-alert retry, 250-row bulk round trips). |
| C-02 | Backend / UI | `/follow-ups` gated F03/F26 panels pass `data ?? []` (failed read looks empty); `/integrations` fires ~21 reads per load; `/knowledge`/`/accounts` extra serial lookups; Shell still calls `getClaims()` on pages that omit email/viewer; no Server-Timing spans on `/book`. | Backend R3; perf PR-02..PR-04, PR-06 | **Done (local).** Follow-ups shows `role="alert"` notices when obligations/aftercare/referrals fail; integrations records/developer history only loads with `?section=developers` or `?section=records`; knowledge directory RPC joins wave 1; accounts embeds project titles; Shell uses request-cached `currentClaims()`/`currentAccount()`; `/book` logs Server-Timing format spans (`web/lib/server-timing.ts`); App Router page-header limitation documented in `performance-and-alerting.md`. Tests: `performance-boundaries.test.ts`. |
| C-03 | Security | Record passkey verification failures in `studio_access_failures`; make the owner-event `count` cast safe; document or revisit throttle fail-open when the throttle RPC errors; consider salting the 40-hex email hash. | Security SP-10, SP-12, SP-13 | **Done (local, trade-offs documented).** Failed passkey verifications are recorded (`kind: 'passkey'`, sign-in email cookie when present, else a stable credential/challenge hash bucket; cancellations skipped); `studio_owner_record_security_event` now accepts only integer strings `0–999999` for `count` and drops anything else; fail-open throttle and unsalted 40-hex hash are documented in `web/docs/runbooks/incident-response.md`. Tests: `mfa-auth.test.ts`, `out-of-scope-db.test.ts` (`count` 1e20, 7.5 dropped; 12 stored). |
| C-04 | Performance | Add public token routes (`/client/[token]`, `/booking/[token]`, `/sourcing/share/[token]`) to `web/scripts/check-bundle-budget.mjs`; monitor the ~11 KB public headroom; make the cron response-deadline pass set-based. | SR-03; perf PR-05 | **Done (local).** Budget script now checks nine routes including the three public token routes; the response-deadline pass upserts each 100-row page in bulk (alerts first, then obligations). Tests: `rollout-fixes.test.ts` (round trips ≤ 3 per table, alert-first). Hosted bundle/baseline measurement still O-07. |
| C-05 | Journeys | Add an action/unit test for `BookingState.values`; fix `web/docs/area-reviews/05-bookings.md` fixture note (`bookingSlots(start, 21)`). | SR-02; areas 1–6 check | **Done (local).** Pure `bookingValuesFromForm()` extracted from `createBooking`; `booking.test.ts` checks `BookingState.values` trimming/caps/echo; area note 05 now matches the `bookingSlots(start, 21)` fixture. |
| C-06 | Growth | Load real F27 before/after, visual review and approved-location evidence; merge repeat bookings from the same email into one lead; decide whether to productise the experiment shortlist and aftercare flow (F26). | Growth re-audit criteria 7, 9, 10 | Open. |
| C-07 | UI | Move repeated hex colours in new modules to shared tokens; check or record `studio_project_workflow_sync` RPC error in the client project page; add truncation marker to the unscoped sourcing board cap. | UI-22; areas 7–11 check | Open. |
| C-08 | Docs | Backend re-audit text says 168 migrations; final branch has 169. The report is kept as written at `6b9ef9e5` and superseded by `reaudit/second-round.md` and `REPORT.md`. | SR-04 | Superseded. Branch now has 170 migrations after the out-of-scope migration. |
| C-09 | Process | True four-level nested subagents were not possible because the subagent tool cannot spawn subagents. If required, run the lead/auditor pattern with a platform that supports nested agents. | REPORT §4 | Open (platform limit). |

## Out-of-scope request flow (built 30 Dec 2026)

A client can now email a request that falls outside the agreed scope. The
inbound route matches the sender to an active client membership, runs the
existing deterministic scope check (`assessClientTaskScope`), and if it is out
of scope stores a draft in `studio_out_of_scope_proposals` with: the reason,
a separate additional-works agreement drafted from a plain-English England and
Wales template, a suggested fee (agreed fee schedule → studio rate line or
minimum → labelled £250 default), bill lines, and the source email.

The owner sees every draft on `/projects/[id]/workflow#out-of-scope`, can edit
the reason, title, covers, exclusions, agreement text, fee and bill wording,
sees the bill rendered as an inline PDF in an iframe on the same page
(`/projects/[id]/out-of-scope/[proposal]/preview`, `Content-Disposition:
inline`), and approves and sends in one click. Approval raises the `VAR-`
invoice in `studio_income`, records the `studio_scope_requests` decision,
queues the client email through the approved outbox and publishes the
agreement to the client project page (`studio_client_out_of_scope_contracts`).
Client change requests can be turned into the same draft with one click.

Details, security notes and limits: [out-of-scope-flow.md](out-of-scope-flow.md).
Tests: `web/tests/out-of-scope.test.ts` (9 unit/static checks),
`web/tests/out-of-scope-db.test.ts` (PGlite: save/edit/approve once, staff and
client boundaries, invoice, outbox, client projection, RLS, C-03 count guard).

## Suggested order

1. O-01 to O-04 (release, credentials, uptime, restore drill).
2. O-06/O-07 (browser and baseline evidence) with C-01..C-05 fixes as found.
3. O-08 owner decisions, then O-09 staging round trips.
4. C-06..C-08 when F27/F26 or the integrations page are next worked on.
