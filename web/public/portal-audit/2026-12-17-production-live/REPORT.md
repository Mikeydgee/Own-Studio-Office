# Portal Audit Report — Own. Studio Desk (Production Live)

**Audit ID:** `2026-12-17-production-live`  
**Date:** 2026-12-17  
**Audit lead:** Buffy (Freebuff), using `portal-audit-lead` with the six sibling lane skills: `portal-ui-design`, `portal-journeys-functions`, `portal-backend-quality`, `portal-security-privacy`, `portal-performance`, `portal-growth-advertising`.  
**Mode:** Read-only. No production mutations, migrations, deploys, promotions, load tests, exploits, provider sends, customer contact or spend. Lanes reused lead-collected live evidence and prior verified local evidence; no heavy test suite was rerun against production.  
**Target:** production branch `own/followup-release` at `c70c672d7a9370552bdbe322eb56cd17739a59dc`; deployed/promoted revision `b22f525b0d5ca2f8ff93e8cbc3f8e708d0b93d0c`; live deployment `dpl_AErMZYjzKkTKZj7bkdnr4xYGQDUg` (READY, `PROMOTED`); production URL https://own-studio-desk.vercel.app/  
**Companion files:** [Audit contract](contract.md) · [Live verification](live-verification.md) · [Delivery plan](delivery-plan.md) · Lane reports: [UI design](lanes/ui-design.md), [Journeys](lanes/journeys-functions.md), [Backend](lanes/backend-quality.md), [Security & privacy](lanes/security-privacy.md), [Performance](lanes/performance.md), [Growth](lanes/growth-advertising.md)

---

## 1. Executive summary

**The promoted production site is live and its release record is coherent.** Production alias `own-studio-desk.vercel.app` resolves to `dpl_AErMZYjzKkTKZj7bkdnr4xYGQDUg`, built from `own/followup-release@b22f525b` and READY/PROMOTED. Production Supabase migration history shows all 137 Studio Desk migrations, including the eight rollout migrations; the manifest records 137/137 applied hashes with no waivers; independent sign-off is approved (reviewer Mike Grant, `2026-12-17T19:56:10Z`); `promotionHold` is `false`; all F01–F28 production flags are `off`. The release gate with ancestry and env-flag comparison exits `0`; the 25 focused release tests pass. The production branch head `c70c672d` adds only the promotion record, aligned test and audit documents; the promotion push did not trigger a new deployment.

**The live public surface behaves as expected for the tests performed.** Anonymous `GET /api/health` returns `200 {"ok":true}`; `/api/v1/health` returns `401` with Bearer, API-version and rate-limit headers; `/` redirects `307` to `/sign-in`; `/sign-in`, `/book` and `/client/sign-in` return `200` with private `noindex, nofollow` metadata and nonce-based CSP/HSTS/security headers; `/preview`, `/robots.txt` and `/sitemap.xml` return `404`. `/book` warm TTFB was `0.313–0.671 s` (n=3) and `/sign-in` was `0.177–0.195 s`; each public page referenced 14 assets with raw download sums of about 791–799 KB.

**No P0 was found, and no open release blocker remains for the currently promoted state with flags off.** The prior production audit recorded 41 findings (6 P1, 33 P2, 2 P3). At the live promoted state, **1 is resolved for the release gate** (`REL-01`), **40 remain open or reduced** (**4 P1, 34 P2, 2 P3**), and **`REL-02` is reduced from P1 to P2** because the repository/CI release gate is fixed while Vercel/GitHub enforcement remains unconfigured. App feature source is unchanged since `761f8a59`/`b22f525b`, so the money, workflow, operations, security, performance, measurement, growth and UI findings remain open.

**Top three priorities:**
1. **Keep F01–F28 `off` until the four P1 rollout-readiness defects are fixed:** accepted fees never reach F15/F28 (`MNY-01`); F24 month-end close fails on `YYYY-MM` (`MNY-03`); F06 approvals do not update source records (`WFL-01`); F03 response deadlines never advance on cron (`WFL-02`). These are latent while flags are `off`, not active live failures.
2. **Close deployment enforcement and metadata gaps (`REL-02`, `REL-03`):** configure Vercel Deployment Checks (currently `checks: []`), verify/set Vercel `productionBranch` to `own/followup-release` (prior audit recorded `main`), require GitHub branch checks, and clear the Actions billing lock that blocks hosted CI/browser runs. A manual deploy can still bypass local/CI gates.
3. **Fix live public/client trust and safety:** bank-holiday slots on `/book` (`WFL-03`), `/book` metadata/privacy/measurement (`GRW-03`, `MEA-01`, `GRW-01`), preview/production shared credentials (`SEC-01`), shared RLS session fail-open (`SEC-02`), MFA and booking abuse throttles (`SEC-03`, `SEC-04`), image-proxy SSRF TOCTOU (`SEC-05`), and missing recovery/incident runbooks (`OPS-04`).

---

## 2. Target and contract

| Item | Value |
| --- | --- |
| Product | Own. Studio Desk for the web (Next.js app in `web/`) |
| Vercel project | `own-studio-desk` (`prj_bQ8O1yKvzjyNAHsZAIZJ401Mbsdv`), team `Own Studio Desk` (`team_1sKRuWi5KlelljPM1EocRdKm`) |
| Production URL | https://own-studio-desk.vercel.app/ |
| Repository | `Mikeydgee/Own-Studio-Office` |
| Production branch | `own/followup-release` at `c70c672d7a9370552bdbe322eb56cd17739a59dc` |
| Deployed/promoted revision | `b22f525b0d5ca2f8ff93e8cbc3f8e708d0b93d0c` |
| Live deployment | `dpl_AErMZYjzKkTKZj7bkdnr4xYGQDUg` — READY, `PROMOTED`, target production; production alias verified 2026-12-17T20:01Z |
| Release manifest | `ops/release-manifest.json`: `commit`/`liveSha` = `b22f525b…`; `parentDeployment`/`candidateDeployment` = `dpl_AEr…`; `promotionHold: false`; 137 migrations, 137 applied, 0 waived; F01–F28 `off`; sign-off approved (release lead John, reviewer Mike Grant, `2026-12-17T19:56:10Z`) |
| Production Supabase | `uxfiadudskvwpvwztozo`; read-only migration history shows all 137 Studio Desk migrations, including `20261219000000`–`20261219070000_rollout_*`; no customer data read |
| Rollback records | Prior promoted `dpl_B2uBdtzW7TmzhQA45HUu8JZheqBs` (`bc8ac733`); old staged `dpl_DiBWucUZ4GRyHZh4WPnxPpG9skrs` (`761f8a59`) was not promoted |
| Prior audits | `docs/portal-audit/2026-12-17-production/` (first production audit at `761f8a59`) and `docs/portal-audit/2026-12-17-production-local/` (local release verification at `b22f525b`) |

**Source-of-truth note.** `git diff --name-only b22f525b..c70c672d -- web/app web/lib web/components web/supabase web/package.json web/next.config.ts web/vercel.json .github` returned no files. App code, migrations and runtime configuration match the deployed build; only the release manifest, release-readiness test and audit documents differ. Full contract: [contract.md](contract.md).

---

## 3. Live verification summary

Detailed commands, evidence and limits: [live-verification.md](live-verification.md).

| Check (2026-12-17T20:01Z–20:03Z unless noted) | Result |
| --- | --- |
| Alias and deployment | `own-studio-desk.vercel.app` points to `dpl_AEr…` from `own/followup-release@b22f525b`; READY/PROMOTED; push of `c70c672d` created no new deployment |
| `GET /` | `307` to `/sign-in`; CSP nonce/`strict-dynamic`, HSTS, `nosniff`, `DENY`, `no-referrer`, permissions-policy, COOP/CORP, private no-store, `noindex, nofollow` |
| `GET /sign-in` | `200`, 12,228 B HTML; private metadata; warm TTFB 0.177–0.195 s (n=3); 14 assets; raw asset sum 798,707 B |
| `GET /book` | `200`, 15,635 B HTML; private metadata; no canonical/OG/privacy link; warm TTFB 0.313–0.671 s (n=3); 14 assets; raw asset sum 791,335 B |
| `GET /client/sign-in` | `200`, 12,377 B HTML; private metadata; warm TTFB 0.156–0.174 s (n=3) |
| `GET /api/health` | `200`, `{"ok":true}` |
| `GET /api/v1/health` (no token) | `401`, Bearer challenge, `x-studio-api-version: v1`, rate-limit 30/remaining 29/reset 60, `cache-control: no-store` |
| `/preview`, `/robots.txt`, `/sitemap.xml` | `404` |
| `/manifest.webmanifest` | `200`; `Own. Studio Desk`, `Studio Desk`, `en-GB`, standalone |
| Release gate (ancestry + all 28 flags `off`) | Exit `0`, `ok: true`, no errors or warnings |
| Focused release tests | 25 passed, 0 failed (`rollout-f01`, `release-readiness`, `release-verifier`) |
| Production migration history (read-only) | All 137 Studio Desk migration names present, including eight rollout migrations |
| Vercel Deployment Checks | `VERCEL_LIST_DEPLOYMENT_CHECKS` for `dpl_AEr…` returned `checks: []` |
| Prior local verification evidence retained | Build passed; 26 public/demo + 32 signed-in Playwright tests passed with axe/overflow checks at 390/768/1440 px; typecheck, `db:check`, 696 unit tests and 6 context integration tests passed at `b22f525b` on loopback fixtures (not rerun live) |

---

## 4. Coverage and limits

**Roles covered by source/prior evidence:** anonymous visitor; capability-link client (`/client/[token]`, `/booking/[token]`, `/sourcing/share/[token]`); signed-in client; staff; owner; worker/cron; booking API token and webhook consumers.

**Covered:** current production-branch source review at `c70c672d`; all prior findings rechecked against unchanged app/migration/runbook files; anonymous live routes, headers, metadata, health, API auth rejection, timings and asset counts; release manifest/test/gate alignment; production migration history names; non-secret Vercel env targets and checks metadata.

**Not tested / blocked:**
- No authenticated hosted production session or customer-test accounts: signed-in owner/staff/client journeys, MFA/passkey enrolment, approvals, finance, growth, sourcing, follow-ups and client viewer were not exercised live.
- No hosted visual, keyboard, screen-reader, zoom or mobile viewport review of the live site; prior loopback Playwright/axe/overflow evidence is reused as local fixture evidence only.
- No production runtime logs, Web Analytics/Speed Insights export, RUM or browser Core Web Vitals; Vercel project has Web Analytics enabled but the app has no analytics component/events.
- No production RLS/policy/role state beyond migration names, no customer data, no backup/PITR query or restore drill; no pg_cron state or live `/api/cron` run; no real provider sends (Resend, Google Calendar, Mem0, DeepSeek, Vercel, GitHub); no load or offensive tests.
- All F01–F28 flags are `off`, so rollout-gated screens and flows are not live-active; findings in those paths are code/rollout-readiness defects.
- Vercel Deployment Checks are empty; prior production-branch metadata `main` was not re-read/changed; GitHub required checks/branch rules were not verified; hosted GitHub Actions runs remain blocked by billing lock.

---

## 5. Release state, configuration gaps and user-only blockers

**Cleared release gates.** The prior human-only gates are satisfied: production migration history shows the eight rollout migrations applied, manifest records 137/137 applied hashes with no waivers, sign-off is approved with reviewer Mike Grant and timestamp, `promotionHold` is false, the fresh `b22f525b` build is promoted as `dpl_AEr…`, and all F01–F28 production env flags are `off`. The release-record commit `c70c672d` is pushed to `own/followup-release`; it changed no app/runtime files and triggered no new deployment.

**Remaining Vercel and GitHub configuration gaps (not silently ignored):**
- **Deployment Checks:** `VERCEL_LIST_DEPLOYMENT_CHECKS` for promoted `dpl_AEr…` returned `checks: []`. No required Vercel check blocks promotion; the release gate and browser suite are not enforced at Vercel promotion.
- **Production branch metadata:** the prior production audit recorded Vercel Git-link `productionBranch: main`; this run's connected tool output was truncated before that field, so it was neither re-read nor changed. Verify or set it to `own/followup-release` and record it.
- **GitHub branch rules/required checks:** not verified. Prior audit also recorded GitHub Actions account billing lock; hosted CI/browser runs remain unavailable, so local gate/e2e evidence is the only executed CI-equivalent evidence.
- **Plan/capacity:** Vercel project/team plan metadata shows `hobby`; `web/README.md` requires a commercial-use plan. Rollout features remain off, but `/api/cron` still runs unconditionally and relies on pg_cron plus external `/api/health` monitoring.

**User-only inputs or approvals needed (do not guess):**
- Vercel/GitHub admin access to configure Deployment Checks, production branch setting and branch protection; clear Actions billing lock or accept manual promotion discipline.
- Authorised hosted test accounts, runtime logs, analytics export and a redacted visual/assistive review to close live signed-in/UI/performance gaps.
- Owner decisions: accepted-fee definition and VAT treatment (`MNY-01`, `MNY-02`); whether to wire or retire F16 (`WFL-04`); booking closure dates/bank holidays (`WFL-03`); preview credential isolation and key rotation (`SEC-01`); commercial plan or signed risk acceptance (`OPS-05`); `/book` crawl/public metadata and privacy notice (`GRW-03`); analytics/RUM approval with token/PII scrubbing (`MEA-01`); backup/restore RPO/RTO and drill approval (`OPS-04`); explicit approval before any flag leaves `off` or any growth spend/publish/contact.

## 6. Findings summary (deduplicated at live promoted state)

Detailed rows with role, route, file/line evidence, impact, fix and acceptance checks are in the six lane reports. This table keeps the prior production audit IDs as the canonical set and maps the lane-local IDs (`JF`, `BQ`, `SP`, `GA`, `PERF`, `UI`) to them. Status reflects the promoted live state with all F01–F28 flags `off`.

| ID | Severity | Status at live promoted state | Lead evidence / lane reference | Next action |
| --- | --- | --- | --- | --- |
| REL-01 | P1 → Closed | **Resolved for release gate** | JF-01/BQ-01/SP-01; 137/137 migrations applied, sign-off approved, hold false, `dpl_AEr…` promoted, flags `off`; gate exit 0 | Keep flags `off`; run staging schema/cron/shadow checks before any enablement |
| REL-02 | P2 residual (was P1) | **Open — repo/CI gate fixed; Vercel enforcement gap** | BQ-02; gate/CI fail closed, auto-deploy off for branch; `VERCEL_LIST_DEPLOYMENT_CHECKS` = `[]`; GitHub rules unverified; Actions billing lock | Configure Vercel Deployment Checks + GitHub branch rules; clear billing lock |
| REL-03 | P2 | **Open — live record aligned; branch metadata gap** | BQ-03; manifest/live alias match `dpl_AEr…`; prior Vercel `productionBranch: main` not re-read/changed | Verify/set Vercel production branch to `own/followup-release`; record it |
| MNY-01 | P1 | Open — latent while F15/F28 `off` | JF-02/GA-03; loaders filter impossible `accepted`/`won` quote statuses; accepted fees absent | Shared accepted-fee mapping from non-void `studio_income`/proposal basis; loader tests |
| MNY-02 | P2 | Open — latent while F15 `off` | BQ-06; gross quote total mapped to net margin | Confirm VAT; read net/VAT from proposal basis; VAT-inclusive test |
| MNY-03 | P1 | Open — latent while F24 `off` | BQ-04; `YYYY-MM` inserted into `date`; PGlite rejects | Normalize to `${period}-01`; check lookup error; PGlite action test |
| MNY-04 | P2 | Open — latent while F24 `off` | BQ-05; reconciliation context/health omits accepted quotes, balances, ledger movements | Load full context and source health; loader/PGlite tests |
| MNY-05 | P2 | Open | JF-05; legacy capability portal payment label can contradict ledger viewer | Derive from ledger or show dated manual note; reconciliation test |
| WFL-01 | P1 | Open — latent while F06 `off` | JF-04; approvals record-only, source unchanged, `sourceAvailable` hard-coded true | Transactional source transitions keyed by revision; stale rejection; tests |
| WFL-02 | P1 | Open — latent while F03 `off` | JF-03; cron skips existing obligations; deadlines advance only on manual action | Cron deadline pass with persisted state and one alert per threshold; frozen-clock test |
| WFL-03 | P2 | Open — live surface | JF-06/GA-06; `bookingSlots` skips weekends only; prior live offered 25/28 Dec 2026; source unchanged | Use England & Wales holiday calendar + owner closures; focused tests |
| WFL-04 | P2 | Mitigated while F16 `off`; unwired | JF-07/BQ-10; no app import of F16 module/table | Keep F16 off/retire, or wire variation action and margin feed |
| OPS-01 | P2 | Open | BQ-07; cron fixed-page pagination/cursor bug | Keyset pagination loop; deterministic idempotent seeding |
| OPS-02 | P2 | Open | BQ-08; rollout errors swallowed; mislabelled `followups` | Check every error; distinct `rollout` label; injected-error tests |
| OPS-03 | P2 | Open | BQ-09/JF-08; loaders hide errors/truncation as empty/all-clear | Shared query helper; unavailable/incomplete states; loader tests |
| OPS-04 | P2 | Open | SP-07/BQ-11; no hosted backup/restore/incident/retention runbooks | Runbooks + dated restore drill; test alert path |
| OPS-05 | P2 | Open | PERF-07; Vercel Hobby plan vs commercial-use requirement; scheduler risk | Commercial plan or signed exception; uptime monitor; cadence doc |
| SEC-01 | P2 | Open | SP-02; preview shares production Supabase URL/Resend/mailbox targets | Isolate preview credentials; rotate if exposed; update env matrix |
| SEC-02 | P2 | Open | SP-03; shared RLS gate omits active-session check; app fails open on RPC error | Add session check to RLS gate; fail closed; DB/unit tests |
| SEC-03 | P2 | Open | SP-04; MFA verify has no app throttle | Hashed throttle buckets before provider call; tests |
| SEC-04 | P2 | Open | SP-05; public booking has no abuse limit | Turnstile/hashed throttle before writes; cap events; tests |
| SEC-05 | P2 | Open | SP-06; image proxy DNS-rebinding/TOCTOU and incomplete range blocking | Pin validated IP/egress proxy; block non-global ranges; tests |
| PERF-01 | P2 | Open | PERF-01; live `/book` warm TTFB 0.313–0.671 s; awaits availability before HTML; prior cold 2.264 s | Parallel reads, stream shell, phase timing, timeout; budget check |
| PERF-02 | P2 | Open | PERF-02; live 14 assets, raw sums 791–799 KB; prior compressed ≈255 KB incl ≈21 KB chat assets | Split `AuthShell`; lazy-load chat/CSS; verify public payload drop |
| PERF-03 | P2 | Open | PERF-03; repeated auth/session checks and eager chat/work-context reads on owner pages | Request-cache auth; combine session/touch; lazy-load chat data |
| PERF-04 | P2 | Open | PERF-04; home page four serial DB stages | Merge independent reads into ≤2 waves; add spans |
| PERF-05 | P2 | Open | PERF-05; cron per-row sequential loops risk 90 s limit; migrations applied close missing-table risk | Set-based/bulk work; time budget; metrics; keep leases/idempotency |
| MEA-01 | P2 | Open | GA-01/PERF-06; Web Analytics switch on but no app analytics/RUM/funnel events; no dataset | Add privacy-safe analytics/RUM + funnel events; scrub tokens/PII; budgets/alerts |
| GRW-01 | P2 | Open | GA-02; `/book` captures no source/UTM/campaign and creates no Growth lead; F28 consultations 0 | Capture first-touch source; link Growth lead; pass booking→enquiry relation |
| GRW-02 | P2 | Open | GA-04; F27 content loader supplies empty facts/quotes/awards/assets; Growth overview lacks links | Load approved evidence/assets; missing-input checklist; owner links |
| GRW-03 | P2 | Open — live surface | GA-05; `/book` private metadata, no canonical/OG/privacy link, missing visit details; robots/sitemap 404 | Route metadata/OG + crawl decision; visit details; privacy link; website link |
| UI-01 | P2 | Open | UI-01; client share panels lack body padding | Padded panel wrapper; 390/1440 px screenshot check |
| UI-02 | P2 | Open | UI-02; sign-in loses email on verify/retry | Carry email through verify; 390 px test |
| UI-03 | P2 | Open | UI-03; Quick add/feed/document dialogs lack focus trap/restore | Shared dialog primitive; keyboard test |
| UI-04 | P2 | Open | UI-04; client RPC error shown as 404 | Temporary-unavailable state; fixture test |
| UI-05 | P2 | Open | UI-05; cancel booking/revoke link lack confirmation | Inline confirmation naming item; focus handling |
| UI-06 | P2 | Open | UI-06; `.text-link` targets about 23 px tall | 44 px phone touch target; computed-size test |
| UI-07 | P2 | Open | UI-07; MFA setup swap does not move/announce focus | Focus code input; polite live region |
| UI-08 | P3 | Open | UI-08; passkey Remove `aria-expanded` hard-coded false | Bind state and `aria-controls` |
| UI-09 | P2 | Likely (inference) | UI-09; growth tables hide columns/overflow on phones | Scroll wrapper or cards; 320/390 px check |
| UI-10 | P3 | Open | UI-10; state/reason chips still 10 px | Raise to documented 12 px floor |

**Counts:** 41 canonical findings — 1 resolved (`REL-01`), 40 open/reduced (4 P1, 34 P2, 2 P3). No P0. The four open P1 items are rollout-readiness defects behind `off` flags; none is active on the promoted live site today.

---

## 7. Growth shortlist (separate from bugs)

Full detail and attribution assumptions: [growth lane §4](lanes/growth-advertising.md). No publishing, ad spend, customer-list upload, lead contact or new tracking is authorised by this audit. Growth work should use the GA-01/GA-02/GA-03/GA-04/GA-05/GA-06 fixes first; those code findings are tracked in section 6.

| Rank | Option | Metric | Guardrail | Test / stop rule |
| --- | --- | --- | --- | --- |
| 1 | Fix and measure the public `/book` landing page (GA-01, GA-05, GA-06, source capture) | Booking request conversion (4-week rolling); qualified-request rate; requested-slot → confirmed rate | No PII in URLs/analytics; exclude private/token paths; accurate closures; privacy link before tracking | 2-week baseline + 4 weeks; revert if conversion falls >20% relative or dud requests rise >10%; pause if studio cannot reply/confirm within 2 working days |
| 2 | Make funnel and attribution trustworthy before scaling channels (GA-02, GA-03, GA-04, GA-01) | Known-source share ≥80% of new enquiries within 60 days; F28 consultations match confirmed bookings within 1/month; accepted fees/CPA reconcile with `studio_income` within 1% | F28 owner-only; opaque campaign codes; no private data; incomplete feeds flagged; manual corrections keep previous source/reason | Run 30 days beside manual ledger; stop using F28 for budget decisions if variance >5% or unknown-source stays >50% |
| 3 | Publish an approved service and pricing policy; clarify consultation/eDesign choice | Qualified enquiries per 100 `/book` sessions by service; quote-to-win rate by service; owner hours per won job | Owner-approved rates only; no unverified claims/awards; rights required for client names/photos; stay within delivery capacity | Run 4–6 weeks for one offer; stop if >5 requests wait >2 days per week or unqualified enquiries double without quote/win improvement; revert if conversion drops >20% relative |
| 4 | Close the aftercare → feedback → referral loop | Feedback replies per completed project; referrals per 10 handovers; origin-project referrals that become enquiries | Explicit contact permission + approved policy + reference before any referral ask; honour opt-out; never infer publication rights; pause on open snags/complaints | Next 5 completed handovers; pause immediately on complaint/opt-out/open snag; stop if <1 feedback reply in 5 projects after 8 weeks |
| 5 | Owner-capped local paid search/social experiment (conditional on options 1–2) | Qualified consultations (primary); won fee; cost per qualified consultation; cost per acquired client | No customer-list upload; no private/portal/client data; consent-compliant tracking; narrow geo; approved claims; monthly cap and explicit owner approval | 30 days or £500 whichever first; stop if <10 eligible leads, 0 qualified consultations after 14 days and £250 spent, or CPA above target; scale only with ≥1 accepted quote at/below target and confirmed capacity |

---

## 8. Delivery summary and decision log

**Fix now (before enabling any rollout flag or the next promotion):** keep F01–F28 `off`; fix the four open P1 defects `MNY-01`, `MNY-03`, `WFL-01`, `WFL-02`; complete `REL-02`/`REL-03` admin configuration; fix live-surface and security items `MNY-02`, `WFL-03`, `OPS-02`, `SEC-01`, `SEC-03`; record the F16 wire-or-retire decision (`WFL-04`).
**Next release:** `MNY-04`, `MNY-05`, `OPS-01`, `OPS-03`, `OPS-04`, `OPS-05`, `SEC-02`, `SEC-04`, `SEC-05`, `PERF-01`–`PERF-05`, `MEA-01`, `GRW-01`–`GRW-03`, `UI-01`–`UI-07`, `UI-09`.
**Later:** `UI-08`, `UI-10`; optional F16 buildout only after the owner decision.

| ID | Decision / verification | Who acts | Approval/access | What closes it |
| --- | --- | --- | --- | --- |
| D-01 | Release gate is closed for promoted `b22f525b`; keep all F01–F28 `off`; before any staged enablement run schema-presence, `/api/cron` and shadow/pilot checks for affected views | Owner, release lead, DB admin | Explicit rollout approval for any flag change | Gate stays exit 0; flags remain `off`; staging smoke and each fixed P1 acceptance test pass before wider enablement |
| D-02 | Close deployment enforcement: configure Vercel Deployment Checks/required checks, verify/set production branch to `own/followup-release`, require GitHub branch checks, clear Actions billing lock | Owner + Vercel/GitHub admin | Vercel/GitHub admin settings and billing access | `checks` lists configured required checks; production branch equals deployed ref; failed gate blocks promotion; hosted CI/browser runs available |
| D-03 | Confirm accepted-fee/VAT definitions and approve finance/reconciliation fixes | Owner/finance + backend | Owner sign-off on definitions; normal deploy gate | `MNY-01`–`MNY-05` acceptance tests pass (including loader/PGlite tests); client payment truth agrees with ledger |
| D-04 | Approve workflow fixes and F16 decision; confirm closure dates | Owner/product + backend | Owner decision on F16 and bank-holiday/owner closures | Approvals update source; cron advances response deadlines; holidays excluded; F16 off/retired or wired and tested |
| D-05 | Isolate preview credentials; fix RLS session gate, MFA/booking throttles and image proxy; add backup/incident/retention runbooks | Owner/DevOps + security/backend | Approval to change env targets and rotate keys; migration approval | Vercel preview targets isolated; fail-closed session and throttle tests pass; dated restore drill and alert-path test recorded |
| D-06 | Approve privacy-safe analytics/RUM, `/book` landing copy/metadata/privacy link and booking source capture; set growth tests and stop rules | Owner + privacy/growth | Privacy review; explicit approval before any spend/publish/contact | Analytics and events verified without token/PII; booking metadata/copy live; synthetic source capture and funnel test pass; stop rules recorded |
| D-07 | Review hosted authenticated UI/journeys, runtime logs and telemetry; choose commercial plan or sign risk acceptance and configure monitor | Owner + reviewer + operations | Authorised test accounts, runtime logs, analytics export, billing/monitor access | Redacted 320/390/1440 px and assistive review recorded; logs/baseline metrics captured; plan/exception recorded and monitor alert tested |

Full owner-ready checklist: [delivery-plan.md](delivery-plan.md).

---

## 9. Checks run and limits

| Check | Result |
| --- | --- |
| Anonymous live curl checks (2026-12-17T20:01Z–20:03Z) | `/` 307; `/sign-in`, `/book`, `/client/sign-in` 200; `/api/health` 200; `/api/v1/health` 401; `/preview`, `/robots.txt`, `/sitemap.xml` 404; `/manifest.webmanifest` 200; headers/metadata/timings/assets captured |
| Live deployment/alias metadata | Production alias resolves to `dpl_AEr…` READY/PROMOTED from `own/followup-release@b22f525b`; latest production-branch deployment unchanged by `c70c672d` push |
| Production migration history (read-only) | All 137 Studio Desk migration names present, including eight `20261219000000`–`20261219070000_rollout_*` migrations |
| Release gate (`RELEASE_REQUIRE_ANCESTRY=1`, `RELEASE_CHECK_ENV_FLAGS=1`, all 28 flags `off`) | Exit `0`; `ok: true`; no errors/warnings |
| Focused release tests (`rollout-f01`, `release-readiness`, `release-verifier`) | 25 passed, 0 failed |
| Vercel Deployment Checks (`dpl_AEr…`) | `checks: []` — none configured |
| `git diff --check` | Clean (before audit-doc commit) |
| Prior local verification retained | `b22f525b`: build passed; 26 public + 32 signed-in Playwright passed; typecheck, `db:check`, 696 unit tests, 6 integration tests passed on loopback fixtures |
| Not run / blocked | Authenticated hosted sessions, hosted visual/assistive/mobile review, runtime logs, analytics export, RUM/Core Web Vitals, live provider sends, live cron, production RLS/customer data, backup/restore drill, load tests, hosted GitHub Actions |

**Residual risk:** The promoted build is live with rollout flags off, and repository/CI gates pass locally, but Vercel/GitHub enforcement is not configured, four P1 rollout defects remain behind off flags, and several live public/client behaviors (holiday slots, booking metadata/privacy, preview credential scope, abuse throttles, session revocation gate, recovery runbooks) remain open. Do not enable rollout flags or treat deployment enforcement as complete until the plan items and user-only approvals in sections 5 and 8 are closed.

---

## 10. Reproducibility and artifacts

**Generated artifacts (this run):**
- [contract.md](contract.md) — audit contract, target, live evidence, roles, journeys, methods and reconciliation rules
- [REPORT.md](REPORT.md) — this lead report
- [live-verification.md](live-verification.md) — live checks, deployment/alias state, configuration gaps and limits
- [delivery-plan.md](delivery-plan.md) — owner-ready tasks, checklists, verification log and human-only gates
- [lanes/ui-design.md](lanes/ui-design.md) — `portal-ui-design` lane
- [lanes/journeys-functions.md](lanes/journeys-functions.md) — `portal-journeys-functions` lane
- [lanes/backend-quality.md](lanes/backend-quality.md) — `portal-backend-quality` lane
- [lanes/security-privacy.md](lanes/security-privacy.md) — `portal-security-privacy` lane
- [lanes/performance.md](lanes/performance.md) — `portal-performance` lane
- [lanes/growth-advertising.md](lanes/growth-advertising.md) — `portal-growth-advertising` lane

**Prior audit artifacts:** `docs/portal-audit/2026-12-17-production/` (9 files) and `docs/portal-audit/2026-12-17-production-local/` (10 files, including local runbook and verification evidence).

**Portal-audit-lead invocation:** `portal-audit-lead` was loaded and followed with six separate lane workers, each using its matching sibling skill, reading the shared contract and writing only its lane file under `docs/portal-audit/2026-12-17-production-live/lanes/`. The lead collected live evidence and reconciled the lane outputs into this report, the live verification record and the delivery plan. No production change, migration, deploy, promotion, provider send, spend or app code fix was made by this audit. No separate follow-up skill definitions are created by `portal-audit-lead`; the six sibling skills and their lane reports above are the audit's skill-derived deliverables, and the delivery plan is its task deliverable.

