# Portal Audit Report — Own. Studio Desk (Production, Local Release Verification)

**Audit ID:** `2026-12-17-production-local`  
**Date:** 2026-12-17  
**Audit lead:** Buffy (Freebuff), using `portal-audit-lead` with the six sibling lane skills: `portal-ui-design`, `portal-journeys-functions`, `portal-backend-quality`, `portal-security-privacy`, `portal-performance`, `portal-growth-advertising`.  
**Mode:** Read-only. No GitHub Actions, no production writes, no migrations, no deploys, no load tests, no exploits, and no customer contact. Local build and loopback browser tests ran without hosted credentials.  
**Target:** production branch `own/followup-release`, local HEAD `b22f525b0d5ca2f8ff93e8cbc3f8e708d0b93d0c`; live/promoted SHA `bc8ac733e9d063d6d4c99c39a21646018b1fec18`.  
**Companion files:** [Audit contract](contract.md) · [Local verification runbook](local-verification.md) · [Delivery plan](delivery-plan.md) · Lane reports: [UI design](lanes/ui-design.md), [Journeys](lanes/journeys-functions.md), [Backend](lanes/backend-quality.md), [Security & privacy](lanes/security-privacy.md), [Performance](lanes/performance.md), [Growth](lanes/growth-advertising.md)

---

## 1. Executive summary

**The local, GitHub-Actions-free release flow now runs end to end in this workspace.** The production build, both e2e suites, typecheck, focused release tests and the release gate all executed from local commands. The gate reaches only the documented human-only gates and stops there.

| Local run area | Result |
| --- | --- |
| Install | `cd web && npm ci` — passed, 128 packages, 0 vulnerabilities |
| Web build | `cd web && npm run build` — **passed**; Next.js 16.5.1, compile 15.7 s, TypeScript 23.0 s, all routes built |
| Public/demo e2e | `cd web && npx playwright test` — **passed**; 26 passed, 1 staging-only skipped, 0 failed |
| Signed-in loopback e2e | `cd web && npx playwright test --config playwright.signed-in.config.ts` — **passed**; 32 passed, 0 failed |
| Focused release tests + typecheck | **passed**; 25 tests passed, typecheck exit 0 |
| Release gate (ancestry + env flags) | **Expected stop at human-only gates**; manifest `commit` refreshed to `b22f525b`, ancestry from `bc8ac733` passed, all 28 env flags matched `off`, no env/ancestry error. Exit 1 errors: `promotion_held`, eight `unapplied_migration` for `20261219000000`–`20261219070000_rollout_*.sql`, `sign_off_not_approved`, `sign_off_approved_at_missing` |

**Release state at HEAD is safer but still blocked.** The release gate now fails closed on the promotion hold, pending sign-off, missing approval time, unapplied migrations and flag drift. CI fails closed when `RELEASE_ENV_FLAGS_JSON` is empty; `web/vercel.json` disables auto-deploy for `own/followup-release`; the browser workflow includes the branch. The manifest records `promotionHold: true` and all F01–F28 production flags `off`. The staged deployment `dpl_DiBWucUZ4GRyHZh4WPnxPpG9skrs` was built with old live flags and must not be promoted.

**No P0 was found.** The prior production audit recorded 41 findings (6 P1, 33 P2, 2 P3). At local HEAD, the P1 release-gate bypass (`REL-02`) is fixed in repository/CI with residual deployment-enforcement work, and two findings are mitigated by the hold/off flags (`REL-01`, `WFL-04`). The money, workflow, security, operations, performance, growth and UI code findings remain open because relevant app code did not change between `761f8a59` and `b22f525b`.

**Top priorities:**
1. **Complete the three human-only release gates** (`REL-01`, `REL-02`, `REL-03`): verify production migration history read-only, back up, apply the eight `20261219*` migrations in order, record hashes, obtain independent sign-off with a timestamp, then separately approve and perform the promotion after rebuilding. Do not promote `dpl_DiBWuc`. Align Vercel production branch/deployment checks.
2. **Fix money and approval truth** (`MNY-01`, `MNY-02`, `MNY-03`, `WFL-01`, `WFL-02`): accepted fees never reach F15/F28; F24 month-end close always fails on `YYYY-MM`; approvals do not update source records; response deadlines never advance on cron.
3. **Harden operations, access and measurement** (`OPS-01`–`05`, `SEC-01`–`05`, `MEA-01`, `GRW-01`–`03`, `PERF-01`–`05`, `UI-01`–`10`): cron pagination/errors, preview env isolation, session revocation gate, MFA/booking throttles, booking landing/measurement and accessibility fixes.

---

## 2. Target and contract

| Item | Value |
| --- | --- |
| Product | Own. Studio Desk for the web (Next.js app in `web/`) |
| Vercel project | `own-studio-desk` (`prj_bQ8O1yKvzjyNAHsZAIZJ401Mbsdv`), team `Own Studio Desk` (`team_1sKRuWi5KlelljPM1EocRdKm`) |
| Production URL | https://own-studio-desk.vercel.app/ |
| Repository | `Mikeydgee/Own-Studio-Office` |
| Production branch | `own/followup-release` |
| Local candidate | `b22f525b0d5ca2f8ff93e8cbc3f8e708d0b93d0c` |
| Prior audited candidate | `761f8a597f7d6280990175f62c4d9eff40638b29` |
| Live/promoted SHA | `bc8ac733e9d063d6d4c99c39a21646018b1fec18` |
| Parent promoted deployment | `dpl_B2uBdtzW7TmzhQA45HUu8JZheqBs` |
| Staged candidate deployment | `dpl_DiBWucUZ4GRyHZh4WPnxPpG9skrs` — do not promote |
| Release manifest | `ops/release-manifest.json` — `promotionHold: true`, 137 migrations, 129 applied, 0 waived, F01–F28 defaults and recorded production flags `off`, sign-off pending |
| Prior production audit | `docs/portal-audit/2026-12-17-production/` |

Full contract: [contract.md](contract.md). The immediate code diff from `761f8a59` to `b22f525b` is limited to release-gate/manifest/CI/Vercel files, release tests and the prior audit docs; app feature source and migrations did not change.

---

## 3. Local verification (no GitHub Actions)

Exact commands and environment notes are in [local-verification.md](local-verification.md).

- Workspace fix: `web/node_modules` was a symlink into `.audit/prod-761f8a59/web/node_modules`, which made Turbopack fail with `Could not find the Next.js package (next/package.json)`. Replacing it with `cd web && npm ci` fixed the build. On a plain machine, the lockfile install creates a normal local `node_modules`.
- Browser prerequisite: Playwright Chromium was not installed. On a normal local machine run `cd web && npx playwright install --with-deps chromium` once. This container has no root; the run used workspace-local extracted libraries/fonts under `.local/` with `LD_LIBRARY_PATH` and `FONTCONFIG_FILE`. That workaround is not part of the repo and is not needed on a normal Mac/Linux machine with package-install rights.
- No `.env` file or hosted credentials were needed for the build or loopback e2e. The fixtures refuse a checkout with local `.env` files present.
- Local run results are recorded in section 1 and in each lane report; all six lane workers reused the lead's verification and did not rerun builds, servers or Playwright.

---

## 4. Coverage and limits

**Roles:** anonymous visitor; client capability link and signed-in client; staff; owner; worker/cron; booking API token and webhook consumers.

**Covered locally at HEAD:**
- All routes compile in the production build.
- Loopback browser tests cover sign-in at 390/768/1440 px with axe and overflow checks; sample workspace at 390/768/1440 px with axe and focus checks; mobile shell, quick add, work queue, follow-ups, Robin home, scoped search, signed-out security redirect; signed-in owner/staff/client fixture flows, MFA/email code, chat file, navigation context, project role journey, public booking hold, Robin intake/client email change, work-activity return and mobile tool shortcut.
- Release gate covers hold, sign-off, migrations, environment flag comparison, production flag comparison and Git ancestry.
- Source review covers all critical journeys and all prior findings at current HEAD, with diff checks confirming unchanged app source.

**Not tested / blocked:**
- No authenticated hosted production session, production Supabase query, migration-history check, RLS/policy verification, runtime log access or analytics export.
- No new live production HTTP probes or live production visual review; prior live evidence is from 2026-12-17T15:08Z–15:20Z at `761f8a59`.
- No real provider sends (Resend, Google Calendar, Mem0, DeepSeek, Vercel), credential testing, load tests or offensive probing.
- `npm run db:check`, `npm test`, `npm run test:integration:context` and a backup/restore drill were not rerun in this local release pass; prior audit evidence for DB/security/focused suites is retained but is not a substitute for production DB inspection.
- Browser runs used loopback fixtures with synthetic people/records, not production data or Supabase RLS fidelity. **The hosted UI was not visually reviewed in this run.**
- Human-only release gates remain open: promotion hold, independent sign-off, and eight unapplied rollout migrations.

---

## 5. Human-only release gates

These gates cannot be cleared by code or by this audit:

1. **Production migration gate (owner + DB admin):** approve a migration window, back up production Supabase, verify production migration history read-only, apply the eight migrations in order — `20261219000000_rollout_helpers.sql`, `20261219010000_rollout_reliability_privacy.sql`, `20261219020000_rollout_owner_workspace.sql`, `20261219030000_rollout_sales_proposals.sql`, `20261219040000_rollout_profit_scope.sql`, `20261219050000_rollout_delivery_capacity.sql`, `20261219060000_rollout_cash_control.sql`, `20261219070000_rollout_retention_growth.sql` — and record their hashes in `ops/release-manifest.json` `appliedMigrations`.
2. **Independent sign-off gate (release lead John + independent reviewer):** complete review, set `signOff.reviewer` to a real reviewer who is not John, set `signOff.status` to `approved`, and set `signOff.approvedAt` to the real review timestamp.
3. **Promotion gate (owner):** do not promote `dpl_DiBWuc...`; rebuild the candidate from the approved commit after migrations/sign-off, verify staging, then clear `promotionHold` only with explicit promotion approval, promote, and update manifest `liveSha`, `parentDeployment` and deployment records. Align Vercel production branch and configure Deployment Checks/required checks.

Exact manual steps and commands: [local-verification.md §6](local-verification.md) and [delivery-plan.md §0](delivery-plan.md).

---

## 6. Findings summary (deduplicated at local HEAD)

Detailed rows with role, route, file/line evidence, impact, fix and acceptance checks are in the six lane reports. This table reconciles them to the prior production audit IDs.

| ID | Severity | Status at `b22f525b` | Lead evidence / lane reference | Next action |
| --- | --- | --- | --- | --- |
| REL-01 | P1 | Mitigated by hold; human gates open | Local gate output; manifest 129/137 applied; JF-01/BQ-01/SP-01 | Complete migration, sign-off and promotion gates |
| REL-02 | P2 residual (P1 gate bypass fixed) | Partial: gate/CI fail closed; auto-deploy off for branch; browser workflow covers branch; Vercel Deployment Checks/required checks unverified | Local gate; `.github/workflows/web-ci.yml`; `web/vercel.json`; BQ-02 | Configure Vercel Deployment Checks + branch rulesets |
| REL-03 | P2 | Open; manifest decision recorded | Manifest `productionBranch: own/followup-release`, hold true; prior Vercel metadata says `main`; BQ-03 | Align Vercel production branch; do not promote stale staged deployment |
| MNY-01 | P1 | Open | Loaders filter invalid quote statuses; JF-02/GA-03 | Shared accepted-fee mapping from income/proposal record |
| MNY-02 | P2 | Open | Gross quote total treated as net; BQ-06 | Confirm VAT treatment; convert net before margin |
| MNY-03 | P1 | Open | `YYYY-MM` inserted into `date`; BQ-04 | Normalize month; add PGlite action test |
| MNY-04 | P2 | Open | Reconcile context/health omissions; BQ-05 | Load accepted quotes, balances, ledger movements, all source health |
| MNY-05 | P2 | Open | Legacy payment label can contradict ledger; JF-05 | Derive payment status from ledger or label dated manual note |
| WFL-01 | P1 | Open | Approvals record-only, stale source not rejected; JF-04 | Transactional source transitions keyed by revision |
| WFL-02 | P1 | Open | Cron does not advance response deadlines; JF-03 | Scheduled deadline pass with alerts |
| WFL-03 | P2 | Open | Holiday slots reproduced at HEAD; JF-06/GA-06 | Use bank-holiday calendar; confirm closure dates |
| WFL-04 | P2 | Mitigated while F16 off; code unwired | No app import of F16 module/table; JF-07 | Wire variation flow or retire F16 |
| OPS-01 | P2 | Open | Cron fixed-page pagination/cursor bug; BQ-07 | Keyset pagination and idempotent seeding |
| OPS-02 | P2 | Open | Rollout errors swallowed; mislabelled `followups`; BQ-08 | Check every error; add `rollout` label |
| OPS-03 | P2 | Open | Loaders hide errors/truncation; false empty views; BQ-09/JF-08 | Shared query helper; unavailable/incomplete states |
| OPS-04 | P2 | Open | No web backup/restore, retention or incident runbooks; SP-07 | Add runbooks and dated restore drill |
| OPS-05 | P2 | Open | Vercel Hobby/commercial plan and scheduler risk; PERF-07 | Commercial plan or signed risk acceptance; monitor `/api/health` |
| SEC-01 | P2 | Open | Preview env shares production Supabase/Resend targets; SP-02 | Isolate preview creds; rotate if exposed |
| SEC-02 | P2 | Open | Shared RLS gate omits active-session check; app fails open on RPC error; SP-03 | Add session check; fail closed |
| SEC-03 | P2 | Open | No MFA verify throttle; SP-04 | Add hashed throttle buckets and test |
| SEC-04 | P2 | Open | Public booking has no abuse limit; SP-05 | Add Turnstile/throttle before writes |
| SEC-05 | P2 | Open | Image proxy DNS-rebinding/TOCTOU risk; SP-06 | Pin validated IP; block non-global ranges |
| PERF-01 | P2 | Open | `/book` TTFB prior live 0.665–0.684 s; source unchanged; PERF-01 | Parallel availability reads, stream shell, timing spans |
| PERF-02 | P2 | Open; reconfirmed at HEAD | Fresh build manifests still include chat JS/CSS on `/book` and `/sign-in`; PERF-02 | Split AuthShell; lazy-load chat |
| PERF-03 | P2 | Open | Owner auth fan-out and eager chat/work-context loads; PERF-03 | Cache auth per request; lazy-load chat data |
| PERF-04 | P2 | Open | Home page serial DB waves; PERF-04 | Merge independent reads; add spans |
| PERF-05 | P2 | Open | Cron per-row sequential loops; PERF-05 | Set-based batch work; time budget |
| MEA-01 | P2 | Open | No analytics/RUM/funnel events in app; GA-01/PERF-06 | Add privacy-safe analytics and budgets |
| GRW-01 | P2 | Open | `/book` captures no source/lead; F28 consultations 0; GA-02 | Capture UTM/source; link Growth lead to booking |
| GRW-02 | P2 | Open | F27 content loader empty; views hard to discover; GA-04 | Load approved facts/assets; add owner links |
| GRW-03 | P2 | Open | `/book` private metadata; missing details/OG/privacy link; GA-05 | Add public landing metadata, copy and privacy link |
| UI-01 | P2 | Open | Client share panels lack body padding; UI-01 | Add padded panel wrapper; screenshot check |
| UI-02 | P2 | Open | Sign-in loses email on verify; UI-02 | Carry email through verify; test at 390px |
| UI-03 | P2 | Open | Quick add/feed/document dialogs lack focus trap; UI-03 | Shared dialog primitive; keyboard test |
| UI-04 | P2 | Open | Client RPC error shown as 404; UI-04 | Temporary-unavailable state; fixture test |
| UI-05 | P2 | Open | Cancel booking/revoke link lack confirmation; UI-05 | Inline confirmation with consequence |
| UI-06 | P2 | Open | `.text-link` targets about 23px tall; UI-06 | 44px phone touch target; computed-size test |
| UI-07 | P2 | Open | MFA setup swap does not move/announce focus; UI-07 | Focus code input; polite live region |
| UI-08 | P3 | Open | Passkey Remove `aria-expanded` hardcoded false; UI-08 | Bind state/`aria-controls` |
| UI-09 | P2 | Likely | Growth tables hide columns/overflow on phones; UI-09 | Scroll wrapper or cards; 320/390px check |
| UI-10 | P3 | Open | State/reason chips still 10px; UI-10 | Raise to documented 12px floor |

---

## 7. Growth shortlist (separate from bugs)

Full detail and attribution assumptions: [growth lane §4](lanes/growth-advertising.md). No publishing, ad spend, lead contact or customer-list upload is authorised by this audit.

| Rank | Option | Metric | Guardrail | Test / stop rule |
| --- | --- | --- | --- | --- |
| 1 | Fix and measure `/book` landing page | Booking request conversion (4-week rolling); qualified-request rate; requested-slot → confirmed rate | No PII in URLs/analytics; exclude private/token paths; accurate closures; privacy link before tracking | 2-week baseline + 4 weeks; revert if conversion falls >20% relative or duds rise >10%; pause if studio cannot reply within 2 working days |
| 2 | Make funnel/attribution trustworthy before scaling | Known-source share ≥80% within 60 days; F28 consultations match confirmed bookings; fees/CPA reconcile within 1% | Owner-only F28; opaque campaign codes; no private data; incomplete feeds flagged | 30 days beside manual ledger; stop using F28 for budget decisions if variance >5% or unknown-source >50% |
| 3 | Publish approved service/pricing policy; clarify consultation/eDesign | Qualified enquiries per 100 `/book` sessions; quote-to-win by service; owner hours per won job | Owner-approved rates only; no unverified claims; rights required; stay within capacity | 4–6 weeks for one offer; stop if >5 requests wait >2 days/week or unqualified enquiries double without improvement |
| 4 | Aftercare → feedback → referral loop | Feedback replies per completed project; referrals per 10 handovers; origin referrals becoming enquiries | Explicit permission/policy/reference; honour opt-out; pause on open snags/complaints | Next 5 handovers; stop if <1 feedback reply in 5 projects after 8 weeks |
| 5 | Owner-capped local paid search/social test (only after 1–2) | Qualified consultations; cost per qualified consultation; cost per acquired client | No list upload/private data; consent tracking; narrow geo; approved claims; monthly cap + explicit approval | 30 days or £500; stop if <10 eligible leads, 0 qualified after 14 days/£250, or CPA above target; scale only with ≥1 accepted quote at/below target |

---

## 8. Delivery summary and decision log

**Fix now (before promotion):** complete the human gates for `REL-01`/`REL-02`/`REL-03`; fix `MNY-01`, `MNY-02`, `MNY-03`, `WFL-01`, `WFL-02`, `WFL-03`, `OPS-02`, `SEC-01`, `SEC-03`; decide whether to wire or retire `WFL-04`.
**Next release:** `MNY-04`, `MNY-05`, `OPS-01`, `OPS-03`, `OPS-04`, `OPS-05`, `PERF-01`–`05`, `SEC-02`, `SEC-04`, `SEC-05`, `MEA-01`, `GRW-01`–`03`, `UI-01`–`07`, `UI-09`.
**Later:** `UI-08`, `UI-10`; optional F16 buildout only after owner decision.

| ID | Decision / verification | Who acts | Approval/access | What closes it |
| --- | --- | --- | --- | --- |
| D-01 | Keep promotion held; verify production migration history read-only; backup; apply eight migrations; record hashes; complete sign-off; verify staging; promote after explicit approval | Owner, release lead John, independent reviewer, DB admin | Owner approval + production read/backup/migration window | Gate passes with approved sign-off, applied hashes and cleared hold; staging checks pass |
| D-02 | Do not promote `dpl_DiBWuc`; rebuild after migrations/sign-off; align Vercel production branch; configure Deployment Checks/branch rules | Owner + Vercel/GitHub admin | Vercel/GitHub admin settings | Vercel production branch equals deployed ref; checks required; manifest live record matches promoted commit |
| D-03 | Confirm accepted-fee/VAT definitions; approve finance/reconciliation fixes | Owner/finance + backend | Owner sign-off on definitions | Loader/PGlite tests show fees, VAT, reconciliation and client payment truth agree |
| D-04 | Approve workflow fixes and F16 decision; confirm closure dates | Owner/product + backend | Owner decision | Approvals update source; cron advances deadlines; holidays excluded; F16 off or wired |
| D-05 | Isolate preview credentials; fix RLS session gate, MFA/booking throttles, image proxy; add backup/incident/retention runbooks | Owner/DevOps + security/backend | Approval to change env/rotate keys; migration approval | Env targets isolated; tests show fail-closed session and throttles; restore drill recorded |
| D-06 | Approve analytics/RUM, `/book` copy/metadata/privacy link and growth tests with stop rules | Owner + privacy/growth | Privacy review; explicit approval before any spend/publish/contact | Analytics verified without token/PII; copy live; test/stop rules executed |
| D-07 | Review hosted authenticated UI/journeys and production telemetry once access exists | Owner + reviewer | Authorised test accounts/logs/analytics | Signed-in viewport and assistive-tech checks; logs and baseline metrics captured |

Full owner-ready checklists: [delivery-plan.md](delivery-plan.md).

---

## 9. Checks run and limits

| Check | Result |
| --- | --- |
| `cd web && npm ci` | Passed; 128 packages, 0 vulnerabilities; real local `node_modules` (symlink into `.audit` removed) |
| `cd web && npm run build` | Passed; compile 15.7 s, TypeScript 23.0 s; 6 static pages; all app routes built |
| `cd web && npx playwright test` | Passed; 26 passed, 1 staging-only skipped, 0 failed |
| `cd web && npx playwright test --config playwright.signed-in.config.ts` | Passed; 32 passed, 0 skipped, 0 failed |
| `cd web && npm run typecheck` | Passed; exit 0 |
| Focused release tests | Passed; 25 passed, 0 failed |
| Release gate with ancestry + env flags | Exit 1 only on human gates: `promotion_held`, eight `unapplied_migration`, `sign_off_not_approved`, `sign_off_approved_at_missing`; ancestry and env-flag checks passed |
| Root `ops/release-manifest.json` | `commit` refreshed to `b22f525b` by `--write`; hold true; sign-off pending; all flags `off` |
| Prior production audit evidence | Retained for live headers/public pages, runtime gap, Vercel metadata, RLS scan and focused security/journey/growth tests; see `docs/portal-audit/2026-12-17-production/` |
| Not run | Full `npm test`, `npm run db:check`, `test:integration:context`, hosted production DB/RLS query, live provider sends, load tests, hosted visual/assistive review, production backup/restore drill |

**Residual risk:** Local build and loopback browser tests confirm the branch runs without GitHub Actions and without hosted credentials, but they do not prove production Supabase migration/RLS state, hosted provider behaviour, real-user performance or human approval. Keep the rollout held and flags off until the human-only gates in section 5 are complete.

---

## 10. Reproducibility and artifacts

**Generated artifacts (this run):**
- [contract.md](contract.md) — audit contract and shared local evidence
- [REPORT.md](REPORT.md) — this lead report
- [local-verification.md](local-verification.md) — exact local commands, fixes, results and manual gate steps
- [delivery-plan.md](delivery-plan.md) — owner-ready checklist and human-only gates
- [lanes/ui-design.md](lanes/ui-design.md) — `portal-ui-design` lane
- [lanes/journeys-functions.md](lanes/journeys-functions.md) — `portal-journeys-functions` lane
- [lanes/backend-quality.md](lanes/backend-quality.md) — `portal-backend-quality` lane
- [lanes/security-privacy.md](lanes/security-privacy.md) — `portal-security-privacy` lane
- [lanes/performance.md](lanes/performance.md) — `portal-performance` lane
- [lanes/growth-advertising.md](lanes/growth-advertising.md) — `portal-growth-advertising` lane

**Prior production audit artifacts:** `docs/portal-audit/2026-12-17-production/` (9 files, committed at `b22f525b`).

**Machine-readable release-gate output from this run:** `.audit/local-release-gate.json` (untracked workspace evidence; not part of the repo artifact set).

**Portal-audit-lead invocation:** `portal-audit-lead` was loaded and followed with six lane workers, each using the matching sibling skill and writing only its lane file under `docs/portal-audit/2026-12-17-production-local/lanes/`. The lead reconciled results into this report and the delivery plan. No production change, migration, deploy or promotion was made by the audit.
