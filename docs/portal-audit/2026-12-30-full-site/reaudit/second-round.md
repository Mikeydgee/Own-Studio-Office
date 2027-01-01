# Second-round fix verification — `2026-12-30-full-site`

**Verified at:** `preview/studio-desk-redesign` HEAD `4fd5ebf7` (commit "Close second-round audit gaps…")
**Mode:** independent read-only verification of source, tests, migrations and build artifacts.
No app code was changed; this is the only file written. The parent ran typecheck, `db:check` and the
full suite; this check ran only quick focused commands: `node ops/verify-release.mjs --json`,
`node scripts/check-bundle-budget.mjs`, and focused tests (`session-gate-db`, `booking`,
`ui-accessibility`: 26/26 pass). No build was run by this check; the fresh build log `/tmp/build2.log`
and `/tmp/build2.exit` (16:48, after the 16:47 commit) were read.

## 1. Claim verdicts

| # | Claim | Verdict | Evidence | Notes / residual risk |
| --- | --- | --- | --- | --- |
| 1 | `20261230178000_session_gate_policies.sql` closes SP-01R; `studio_members_self` gated on live session; documents/templates/revisions require `project_staff(false)`; new test in `session-gate-db.test.ts` | **Verified (local)** | Migration `web/supabase/migrations/20261230178000_session_gate_policies.sql:6-12` (member read policy), `:14-27`, `:29-42`, `:44-57`, `:59-72` (documents, document revisions, templates, template revisions). Test `web/tests/session-gate-db.test.ts:96-121`. Focused run passes (2/2 in that file; all 169 migrations applied from scratch by its harness). | No recursion: `studio_members_self` calls the security-definer `studio_auth_session_active()` (reads `auth.sessions` only); `project_staff` is security-invoker and reads `studio_members` under the gated policy; no policy on `studio_members` calls `project_staff`. No valid-access loss found: an enabled, aal2 member with a live session still passes `project_staff(false)` and reads tasks, approved documents, approved templates and its own member row (test asserts each). Inline policies on other tables read `studio_members` under RLS, so they are gated the same way. Residual: the test covers representative tables only; security-definer views/RPCs are not re-scanned here; hosted Data API not probed. |
| 2 | `ops/release-manifest.json` lists 169 candidate migrations; area note 19 corrected (fixes backend R1) | **Verified** | `ops/release-manifest.json`: `migrations` = 169, `appliedMigrations` = 140 (untouched). `node ops/verify-release.mjs --json`: 29 errors, **all** `unapplied_migration`; zero `unmanifested_migration` and zero `migration_hash_mismatch`. Area note `web/docs/area-reviews/19-rollout-reliability.md:49-55` now says 169 candidate / 29 owner-pending; `web/docs/runbooks/backup-restore.md:12,88` updated to 169. Focused `release-readiness.test.ts` passes. | Release gate is still not green: the 29 `unapplied_migration` errors need owner-applied migrations/waivers and promotion sign-off (expected, owner-only). Re-audit report text still says 168 migrations; the added policy migration makes 169 (documentation staleness only). |
| 3 | UI-20 phone tap targets and UI-21 Brief modal focus | **Partial** | Fixed: `web/app/studio.css:1346-1354` (follow-up snooze summary/options, follow-up close, notice-bar action button, notice clear, `button.quiet`; each ≥44 px min-height and min-width at ≤680 px, later in the file than the 32–36 px base rules so they win); `web/app/handoffs/handoffs.css:82` (handoff close 44×44); `web/app/brief/view.tsx:432,1190` (heading `tabIndex={-1}` focused on open, fallback Close). Focused `tests/ui-accessibility.test.ts` still passes. | **Not fixed:** Growth dialog close (`web/app/growth/growth.module.css:545-556`, `.closeButton` stays 40×40) and Templates dialog close (`web/app/templates/templates.module.css:342-346`, 40×40) have no phone override. The patch skipped those files because their media queries are written with spaces. Also `.followup-secondary` (`studio.css:847`) is 38 px on phones (not in the UI-20 list). No browser measurement of any rule. |
| 4 | JF-09 `/book` form keeps typed values on error; focused holiday/closure test added (JF-01 residual) | **Verified (source + test) / echo browser-unverified** | `web/lib/booking.ts:43-52` (`BookingValues`, `BookingState.values`); `web/app/book/actions.ts:20-32` builds sanitized `values` and one `fail()` helper, and every error return uses `fail(...)` (only `ok: false` in the file is the helper); `web/app/book/booking-form.tsx:24-45` keys/remounts the form from `state.values` and restores name, email, phone, kind, slot (only if still offered), notes and consent. New test `web/tests/booking.test.ts:358` excludes Christmas Day, Boxing Day substitute, weekend and New Year's Day, and verifies a closure is excluded and refused by `slotIsAllowed`; it passes. | No automated test asserts `BookingState.values` echo, and no browser run confirms React 19 form reset behaviour or focus placement after remount. The values key is client-side only and React escapes `defaultValue`; no PII exposure found. XSS/markup injection risk: none found. |
| 5 | `web/scripts/check-bundle-budget.mjs` + `postbuild`/`budget:check` enforce public ≤200 KB and signed-in ≤400 KB gzip-9 from the build | **Verified (build + script), limited route coverage** | `web/scripts/check-bundle-budget.mjs:16-18` budgets and routes; `web/package.json:20-21` `postbuild` and `budget:check`. Fresh build at 16:48 (after commit) exited 0 and `/tmp/build2.log:148` shows "Bundle budgets pass". Independent rerun on HEAD build artifacts exits 0: book 188.4 KB, answers 188.0 KB, privacy 187.0 KB, sign-in 189.2 KB, client/sign-in 187.5 KB (limit 200), accounts 243.3 KB (limit 400), gzip-9, counting the route's static chunks from its client-reference manifest, shared `rootMainFiles` and referenced CSS. | Only six routes are checked; dynamic public token routes (`/client/[token]`, `/booking/[token]`, `/sourcing/share/[token]`) are not. Public headroom is about 11 KB before the 200 KB limit, so normal growth will trip the gate. The numbers differ from the performance lane's ad-hoc 54–59 KB because this check includes root runtime chunks and referenced CSS — both are local gzip-9 estimates, not hosted transfer. No hosted TTFB/Core Web Vitals baseline exists. |

## 2. Adjusted lane criteria after the second round

Only criteria touched by the verified claims are adjusted; all other scores and all blocked items
from the six lane re-audit reports stand.

| Lane | Criterion | Before | After | Reason |
| --- | --- | --- | --- | --- |
| Security | 1 Authentication and live-session gate | 8 | **10** (local) | SP-01R closed and tested: shared gate, account RPCs, inline membership policies and approved documents/templates/revisions all require a live session. Residual hosted probes remain outside this criterion's local evidence. |
| Security | 4 RLS and tenant/record scoping | 8 | **9** | SP-01R and aal2-only document/template reads fixed; representative PGlite test added. Not 10: test covers selected tables, no exhaustive policy scan, no hosted RLS probe. |
| Journeys | 1 discovery → booking → confirm | 8 | **9** | Holiday/closure exclusion now has a focused passing test; `/book` error value retention verified in source. Echo not browser-tested; hosted booking path still blocked. |
| Journeys | 10 permissions, role denial, recovery/retry | 9 | **9** | Unchanged; retry improvements verified, but hosted journeys and browser checks are blocked. |
| Backend | 10 Documented operations, rollback and release record | 7 | **8** | Release manifest drift fixed (169 candidate, zero unmanifested/hash mismatch) and area note corrected. Not 10: 29 owner-pending unapplied migrations/waivers, sign-off and hosted drills blocked. |
| UI | 3 Keyboard access, focus order, focus trap and restore | 9 | **9** | UI-21 Brief modal focus fixed in source; no manual keyboard/screen-reader run. |
| UI | 9 Touch targets and typography floors | 8 | **8** | Major controls fixed, but Growth and Templates dialog close buttons remain 40×40 px on phones and `.followup-secondary` is 38 px; no viewport run. |
| Performance | 7 Measured budgets | 5 | **7** | Budgets documented and enforced by `postbuild` on a fresh build; public routes 187–189 KB gzip-9. Not higher: no hosted or authenticated TTFB/CWV baseline, six-route coverage only. |
| Performance | 10 Regressions covered by build/tests | 8 | **9** | Build now fails on a payload-budget breach (postbuild ran and passed); tests remain static/pure with no query-count trace or runtime budget test. |

Resulting lane minimums (strict, with hosted/owner-only items still blocked):

| Lane | Prior re-audit | After second round | Floor |
| --- | --- | --- | --- |
| Security & privacy | 8 | **8** | Criterion 10 (hosted restore drill, alert-path test, retention decision, env separation — blocked) |
| Journeys & functions | 9 | **9** | Criteria 1–10 all 9 (hosted journeys and browser checks blocked) |
| Backend quality | 7 | **8** | Criteria 9 and 10 (hosted credential separation, 29 pending migrations/sign-off — blocked) |
| UI design | 7 | **7** | Criterion 5 (contrast/zoom/reduced-motion browser passes not run) |
| Performance | 5 | **7** | Criteria 1, 7, 8 (hosted TTFB, hosted alerting/uptime monitor, authenticated baselines — blocked) |
| Growth & advertising | 7 | **7** | Unchanged (hosted verification, owner sign-off, F27 evidence and F26 aftercare gaps) |

## 3. New / remaining issues from this verification

- **SR-01 (P2, UI-20 partial):** add phone rules (≤680 px) for `.closeButton` in
  `web/app/growth/growth.module.css:545-556` and `web/app/templates/templates.module.css:342-346`
  (44×44 px) and for `.followup-secondary` (`web/app/studio.css:847`, 38 px → 44 px).
- **SR-02 (P3, JF-09 evidence):** add a unit/action test for `BookingState.values` (assert every
  error return includes the typed values and success returns none); browser check of the remount
  remains blocked.
- **SR-03 (P3, performance budget coverage):** extend `ROUTES` in `web/scripts/check-bundle-budget.mjs`
  to the public token routes (`client/[token]`, `booking/[token]`, `sourcing/share/[token]`) once
  their manifests are confirmed, and watch the ~11 KB public headroom.
- **SR-04 (P3, documentation):** backend re-audit text still says 168 migrations; HEAD has 169 after
  `20261230178000_session_gate_policies.sql`. `verify-release` still exits 1 with 29
  `unapplied_migration` errors until the owner applies/waives and signs off.
- **Blocked (not passed):** hosted restore drill, alert-path/uptime-monitor test, hosted
  preview/production credential separation, Vercel release settings, real provider round trips,
  hosted TTFB/CWV and browser/keyboard checks.

## 4. Lead follow-up after this verification

- **SR-01 fixed in `88dcd476`:** phone (≤680 px) 44×44 px rules now exist for
  Growth and Templates `.closeButton` (`growth.module.css`, `templates.module.css`),
  `.followup-secondary` (`studio.css`) and Brief `.figureAction`/`.miniButton`
  (`brief.module.css`); handoffs close and notice bar were already covered.
  Still source-verified only; no browser measurement.
- **SR-03 open:** bundle budget still checks six routes; public token routes are
  listed in `delivery-plan.md` C-04.
- **SR-04 noted:** backend re-audit text stays as written at `6b9ef9e5`; final
  branch has 169 migrations and `verify-release` shows only 29 owner-pending
  `unapplied_migration`.
- Final verification at `88dcd476`: build exit 0 with bundle budget pass; full
  suite 993/993 pass (`/tmp/test3.log`).
