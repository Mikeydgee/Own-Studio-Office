# Full-site audit scorecard — 30 December 2026

**Rubric:** [contract.md](contract.md). A lane scores 10 only when **every**
criterion is 10 with cited evidence. Hosted, browser or owner-only checks that
could not run are marked blocked and are **not** scored as passed.

## 1. Lane scores

| Lane | First audit `8973112d` | Re-audit `6b9ef9e5` | After second round `88dcd476` | What keeps it below 10 |
| --- | --- | --- | --- | --- |
| UI design | 5 | 7 | **7** | Criterion 5 at 7: no measured contrast for new colours, no 200% zoom/reflow or reduced-motion browser pass. Criterion 2/9 at 8: no 320–1440 px browser measurement; phone button targets improved (44 px rules added for all named controls) but unmeasured. Browser/axe/screen-reader checks blocked. |
| Journeys & functions | 7 | 9 | **9** | Every criterion 9: JF-09 typed-value echo source-verified but no action test or browser run; hosted Auth/OTP/calendar/viewer journeys blocked. |
| Backend quality | 3 | 7 | **8** | Criterion 9 at 8: preview/production credential separation and hosted provider/auth round trips blocked. Criterion 10 at 8: manifest complete for 169 candidates but 29 `unapplied_migration` and sign-off are owner actions; hosted drills blocked. |
| Security & privacy | 4 | 8 | **8** | Criterion 10 at 8: runbooks written, hosted restore drill and synthetic alert-path test blocked; `studio_security_events` retention is an owner decision. Criterion 4 at 9: representative revoked-session RLS tests pass; hosted Data API not probed; unsalted failure hash and fail-open throttle trade-off noted. |
| Performance | 2 | 5 | **7** | Criteria 1, 7, 8 at 7: hosted TTFB / Core Web Vitals and authenticated baselines blocked; hosted alerting (uptime monitor, Vercel/Supabase/Resend alerts, synthetic test) owner-blocked; budget script covers six routes (public token routes not yet covered). Criterion 5 at 8: response-deadline pass still row-by-row. |
| Growth & advertising | 1 | 7 | **7** | Criteria 6 and 9 at 7: no owner-approved public fee/service levels or live quote-to-win evidence (live ledger unverified); F26 aftercare/referral remains flaged off and unverified. Hosted funnel rows / rendered headers / indexing unverified; public measurement and crawl policy lack owner sign-off; F27 before/after, visual review and approved locations still empty; lead linkage is best-effort and non-transactional. |

### Criterion detail (latest re-audit, with second-round adjustments)

- **UI:** 9, 8, 9, 9, **7**, 9, 9, 9, 8, 9 → lane 7.
- **Journeys:** 9, 9, 9, 9, 9, 9, 9, 9, 9, 9 → lane 9.
- **Backend:** 9, 10, 9, 9, 9, 10, 9, 9, 8, 8 → lane 8.
- **Security:** 10, 9, 9, 9, 9, 9, 9, 10, 9, 8 → lane 8.
- **Performance:** 7, 9, 8, 8, 8, 9, 7, 7, 10, 9 → lane 7.
- **Growth:** 8, 9, 9, 8, 8, 7, 8, 9, 7, 7 → lane 7.

Full evidence: [reaudit/](reaudit/) (six lane files + `second-round.md`).

## 2. Area scores (local re-check, `88dcd476`)

| Area | Score | Source | Main limiters |
| --- | --- | --- | --- |
| 1 Today | 8 | `reaudit/areas-01-06.md` | Browser/hosted checks blocked; Quick add etc. source-verified only. |
| 2 Studio brief | 8 | same | Browser/hosted checks; brief action buttons now 44 px on phones (source). |
| 3 Office | 9 | same | Browser/hosted checks. |
| 4 Handoffs | 9 | same | Browser/hosted checks. |
| 5 Bookings (`/book`, `/bookings`, `/booking/[token]`) | 8 | same | Browser round trip of typed-value echo blocked; area note 05 has a stale fixture note. |
| 6 Enquiries | 9 | same | Browser/hosted checks; rollout F03 live evidence blocked. |
| 7 Questions + `/answers` | 8 | `reaudit/areas-07-11.md` | Hosted writes/email/browser checks. |
| 8 Follow-ups | 8 | same | Gated F03/F26 panel reads show empty on failed read; hosted checks. |
| 9 Projects + client viewer | 8 | same | `studio_project_workflow_sync` RPC result unchecked (UI-22); hosted viewer checks. |
| 10 Finance | 8 | same | Rollout flags off; minor action read-error / F24 VAT basis residuals; hosted ledger unverified. |
| 11 Procurement | 8 | same | Unscoped 500-item cap has no truncation marker; hosted checks. |
| 12–17 Growth, Customers, Knowledge, Templates, own.site, Integrations | 7–9 by lane | Lane re-audits + area notes 12–17 | See lane gaps above; hosted/owner evidence blocked. |
| 18 Accounts | 8 | `reaudit/areas-07-11.md` §4 | Hosted Auth admin/worker round trips and browser/MFA checks blocked. All requested capabilities present. |
| 19 Rollout reliability | 8 | `area-reviews/19-rollout-reliability.md`, lanes | Flags off; hosted cron durations and provider calls blocked. |

## 3. Verified local evidence

- Typecheck pass; `db:check` pass with 169 migrations; full suite **993/993**
  pass at `88dcd476`; production build exit 0 with bundle budget pass (six
  routes: public 187–189 KB gzip-9 vs 200 KB budget, `/accounts` 243 KB vs
  400 KB).
- `verify-release`: 0 unmanifested migrations, 0 hash mismatches, 29
  owner-pending `unapplied_migration`, `appliedMigrations` and promoted
  release fields untouched.
- Tests added or extended: session gate (incl. inline policies), MFA throttle,
  photo proxy pinning, booking source/throttle/holiday-closure slots,
  web measurement, rollout fixes, accounts (12 unit + 10 PGlite incl. anomaly
  rule E, park dual-role, control chars), UI/accessibility static guards,
  performance boundaries, release readiness, daybook aliases.

## 4. Blocked / not passed

Hosted Supabase and Vercel state, environment-variable scoping (SEC-01),
real Auth/Resend/Google/Mem0 round trips, backup/PITR restore drill, live
alert-path and uptime-monitor test, production TTFB / Core Web Vitals / RUM,
signed-in browser, keyboard, screen-reader and viewport passes, search-engine
indexing, owner sign-off on pricing, privacy, measurement, crawl policy,
records retention and feature flags (F26), and the 29 pending migrations /
release sign-off. These are tracked in [delivery-plan.md](delivery-plan.md).

## 5. Local P3 polish round — 30 December 2026 (working tree)

Lane and area scores above are unchanged. The rubric gives a 10 only when
every criterion is 10 with cited evidence; this round closed local code
gaps, but the remaining limits are hosted, browser or owner-only checks that
still could not run here. Do not raise a score until that evidence exists.

### Closed locally

- **C-01** Backend residuals: account email replay notice; F24 VAT uses the
  accepted basis revision; response alerts upsert before obligations so a
  failed alert retries on the next run.
- **C-02** Backend/UI residuals: `/follow-ups` shows a `role="alert"` notice
  when obligations, aftercare or referrals fail to load; `/integrations`
  loads developer and records history only for `?section=developers` or
  `?section=records`; `/knowledge` moves the account directory RPC into wave
  1; `/accounts` embeds project titles; the Shell uses request-cached
  `currentClaims()`/`currentAccount()`; `/book` records Server-Timing spans
  (function log only for App Router pages — see the performance runbook).
- **C-03** Security residuals: failed passkey verifications are recorded
  (email cookie when present, else a stable credential bucket; cancellations
  skipped); the owner security-event `count` cast rejects non-integers and
  out-of-range numbers without raising; throttle fail-open and the unsalted
  40-hex failure hash are documented as known trade-offs in the
  incident-response runbook.
- **C-04** Budget script covers nine routes, including `client/[token]`,
  `booking/[token]` and `sourcing/share/[token]`; the cron response-deadline
  pass is set-based per 100-row page with alerts first.
- **C-05** `BookingState.values` has a unit test through
  `bookingValuesFromForm()`; the stale fixture note in
  `web/docs/area-reviews/05-bookings.md` is corrected.
- **New feature — out-of-scope request flow:** inbound client email or client
  change request → scope check → draft separate additional-works agreement
  and bill with suggested fee → owner edits and previews the bill inline as
  PDF → owner approves once → invoice, scope decision, queued client email
  and client-page publication. See [out-of-scope-flow.md](out-of-scope-flow.md).

### Verified locally in this round

- `npm run typecheck` exit 0; `npm run db:check` pass with 170 migrations.
- Focused tests: 84 unit/static (booking, rollout fixes, MFA/passkey,
  performance boundaries, accounts, out-of-scope, quote PDF, projects,
  project workflow) and 15 PGlite DB tests (accounts DB, out-of-scope DB,
  project workflow) pass. Full `npm test` was not re-run in this round.
- `npm run build` exit 0; bundle budget passes on nine routes: public
  `book` 188.4 KB, `answers` 188 KB, `privacy` 187 KB, `sign-in` 189.2 KB,
  `client/sign-in` 187.5 KB, `client/[token]` 178 KB, `booking/[token]`
  186.9 KB, `sourcing/share/[token]` 187.2 KB (all ≤ 200 KB); `accounts`
  243.4 KB (≤ 400 KB).
- `node ops/verify-release.mjs --json`: 0 unmanifested migrations, 0 hash
  mismatches, 30 `unapplied_migration` (29 previous + the new
  `20261230180000_out_of_scope_proposals.sql`), applied history and promoted
  fields untouched.

### What still keeps areas below 10

| Lane | Remaining limiter (all blocked here) | Owner item |
| --- | --- | --- |
| UI | Contrast measurements for new colours; 320/390/768/1440, 200% zoom, reduced-motion, keyboard and screen-reader browser pass; the new out-of-scope form/iframe has not been viewed in a browser. | O-06 |
| Journeys | Hosted Auth/OTP/calendar/viewer round trips; browser run of typed-value echo, out-of-scope email-to-approve journey and cancel confirm. | O-06, O-09 |
| Backend | 30 pending migrations and release sign-off; hosted provider round trips; backup/PITR restore drill. | O-01, O-04, O-09 |
| Security | Hosted restore drill and synthetic alert-path test; Data API probe; retention window decision; accepted trade-offs (throttle fail-open, unsalted hash) remain documented, not removed. | O-04, O-05, O-08 |
| Performance | Hosted TTFB and Core Web Vitals baselines; uptime/synthetic alerts; public bundle headroom is 10.8 KB on `sign-in` and ~12 KB on token routes; `/book` Server-Timing is log-only. | O-03, O-07 |
| Growth | Owner sign-off on public pricing, privacy, measurement and crawl policy; live quote-to-win ledger evidence; F26/F27 enablement and before/after evidence; hosted funnel rows and indexing. | O-07, O-08 |

## 6. Deep links added in this round

- `/projects/[id]/workflow#out-of-scope`: draft agreement cards, inline bill
  PDF preview (`/projects/[id]/out-of-scope/[proposal]/preview`), edit form,
  one-click approve, and links to `Finance` invoice anchors
  (`/finance?project=<id>#income-<invoice>`), the Client Viewer and back to
  drafts.
- Client change-request card links directly to the draft created for it, or
  offers the one-click draft button.
- Client project page `#client-out-of-scope`: approved agreements link to
  `#client-invoices` for the matching `VAR-` invoice.
- Client invoices list already anchors each invoice by id; client contract
  revisions, stage panels and handover remain on the same page.
