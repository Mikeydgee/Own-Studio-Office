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
