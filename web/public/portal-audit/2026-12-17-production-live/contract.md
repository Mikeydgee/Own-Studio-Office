# Portal Audit Contract — Own. Studio Desk (Production Live)

Audit ID: `2026-12-17-production-live`  
Lead: Buffy (Freebuff), using `portal-audit-lead` and the six sibling lane skills: `portal-ui-design`, `portal-journeys-functions`, `portal-backend-quality`, `portal-security-privacy`, `portal-performance`, `portal-growth-advertising`.  
Started: 2026-12-17T20:00Z  
Default mode: **read-only**. No production mutations, no external effects, no load tests, no exploits, and no secrets in findings. Do not inspect private customer records or paste credentials.

## 1. Target and revision

| Item | Value |
| --- | --- |
| Product | Own. Studio Desk for the web (Next.js app in `web/`) |
| Vercel project | `own-studio-desk` (`prj_bQ8O1yKvzjyNAHsZAIZJ401Mbsdv`), team `Own Studio Desk` (`team_1sKRuWi5KlelljPM1EocRdKm`) |
| Production URL | https://own-studio-desk.vercel.app/ |
| Repository | `Mikeydgee/Own-Studio-Office` |
| Production branch (remote head) | `own/followup-release` at `c70c672d7a9370552bdbe322eb56cd17739a59dc` |
| Deployed and promoted revision | `b22f525b0d5ca2f8ff93e8cbc3f8e708d0b93d0c` |
| Live deployment | `dpl_AErMZYjzKkTKZj7bkdnr4xYGQDUg` — READY, `readySubstate: PROMOTED`, target `production`, built from `own/followup-release@b22f525b`; production alias `own-studio-desk.vercel.app` resolves to it (verified 2026-12-17T20:01Z) |
| Release manifest | `ops/release-manifest.json`: `commit` and `liveSha` = `b22f525b…`; `parentDeployment` and `candidateDeployment` = `dpl_AErMZYjzKkTKZj7bkdnr4xYGQDUg`; `promotionHold: false`; 137 migrations, 137 applied, 0 waived; `flagDefaults` and `productionFlags` F01–F28 all `off`; sign-off `approved` (release lead John, reviewer Mike Grant, `approvedAt: 2026-12-17T19:56:10Z`) |
| Production Supabase | `uxfiadudskvwpvwztozo` (from the Vercel production `SUPABASE_URL`). Read-only migration history shows all 137 Studio Desk migration names, including the eight `20261219000000`–`20261219070000_rollout_*` migrations. Lead queried schema history only; no customer records were read. |
| Production env (non-secret view) | `STUDIO_F01_MODE`…`STUDIO_F28_MODE` = `off`; `STUDIO_DEMO_ENABLED` = `false`; `STUDIO_ROBIN_HOME_ENABLED`, `STUDIO_PROJECT_CONTEXT_ENABLED`, `STUDIO_CLIENT_VIEWER_ENABLED`, `STUDIO_CLIENT_VIEWER_OTP_ENABLED`, `STUDIO_ROBIN_INTAKE_ENABLED`, `STUDIO_ROBIN_CLIENT_EMAIL_CHANGE_ENABLED` = `true`; `STUDIO_DESK_URL` = `https://own-studio-desk.vercel.app/`; Web Analytics enabled; one Vercel cron `/api/site-scan` daily at 08:00 UTC |
| Vercel configuration gaps | `VERCEL_LIST_DEPLOYMENT_CHECKS` for `dpl_AEr…` returned `checks: []` — no Vercel Deployment Checks configured. The prior production audit recorded Vercel Git-link `productionBranch: main`; the current connected tool output was truncated before that field, so it was not re-read or changed this run. GitHub required checks/branch rulesets were not verified. |
| Previous audits | `docs/portal-audit/2026-12-17-production/` (first production audit at `761f8a59`) and `docs/portal-audit/2026-12-17-production-local/` (local release verification at `b22f525b`) |

**Source-of-truth note.** The remote production branch head `c70c672d` adds only the promotion record in `ops/release-manifest.json`, the aligned `web/tests/release-readiness.test.ts`, and the audit documents on top of the deployed `b22f525b` commit. `git diff --name-only b22f525b..c70c672d -- web/app web/lib web/components web/supabase web/package.json web/next.config.ts web/vercel.json .github` returned no files. App code, migrations and runtime configuration are identical to the live promoted build (`dpl_AEr…`). The branch was pushed to `own/followup-release` at `c70c672d` after promotion; no new Vercel deployment was triggered by that push (latest production-branch deployment remains `dpl_AEr…`).

### Lead-collected live evidence (anonymous curl GETs, 2026-12-17T20:01Z–20:03Z, no auth, no mutations)

- `GET /` → `307` to `/sign-in`; headers include nonce-based CSP (`default-src 'self'; script-src 'self' 'nonce-…' 'strict-dynamic'; …; frame-ancestors 'none'; form-action 'self'`), `strict-transport-security: max-age=31536000`, `x-content-type-options: nosniff`, `x-frame-options: DENY`, `referrer-policy: no-referrer`, `permissions-policy: camera=(), microphone=(), geolocation=(), publickey-credentials-get=(self), publickey-credentials-create=(self)`, COOP and CORP `same-origin`, `cache-control: private, no-cache, no-store`, `x-robots-tag: noindex, nofollow`.
- `GET /sign-in` → `200`, HTML 12,228 bytes; title `Own. Studio Desk`; meta description `Private workspace for Own. Interior Design`; robots `noindex, nofollow`; warm TTFB 0.177–0.195 s (3 requests).
- `GET /book` → `200`, HTML 15,635 bytes; same private title/description/robots metadata; no canonical, Open Graph or privacy link in the HTML; warm TTFB 0.313–0.671 s (3 requests).
- `GET /client/sign-in` → `200`, HTML 12,377 bytes; same private metadata; warm TTFB 0.156–0.174 s (3 requests).
- `GET /preview` → `404`; `GET /robots.txt` → `404`; `GET /sitemap.xml` → `404`.
- `GET /api/health` → `200`, `{"ok":true}` (11 bytes).
- `GET /api/v1/health` → `401` JSON (116 bytes), `www-authenticate: Bearer`, `x-studio-api-version: v1`, `x-ratelimit-limit: 30`, `x-ratelimit-remaining: 29`, `x-ratelimit-reset: 60`, `cache-control: no-store`.
- `GET /manifest.webmanifest` → `200`; name `Own. Studio Desk`, short name `Studio Desk`, `lang: en-GB`, standalone display.
- `/book` and `/sign-in` each reference 14 `/_next/static/immutable/chunks/*` JS/CSS assets. Raw (no `Accept-Encoding`) curl download sum of those assets: 791,335 bytes (`/book`) and 798,707 bytes (`/sign-in`). Compressed HTML transfer with `--compressed`: 3,682 bytes (`/book`) and 3,092 bytes (`/sign-in`). Source is unchanged from the prior audit; the same chat-heavy asset pattern applies.
- Deployment URLs (`*-own-studio-desk.vercel.app`) are not anonymously comparable; alias evidence above is from the Vercel API.

### Lead-verified release state

- Release gate (with Git ancestry and all 28 env flags `off`): exits `0`, `ok: true`, no errors or warnings.
- Focused release tests (`tests/rollout-f01.test.ts`, `tests/release-readiness.test.ts`, `tests/release-verifier.test.ts`): 25 passed, 0 failed.
- Promoted deployment `dpl_AEr…` is READY/PROMOTED; `/api/health`, `/sign-in` and `/book` returned `200`.
- Previous local audit evidence (build, both Playwright suites, typecheck, `db:check`, `npm test`, integration context) remains in `docs/portal-audit/2026-12-17-production-local/local-verification.md`; none of those heavy tests were rerun in this read-only live audit.

## 2. Roles in scope

- Anonymous visitor: `/book`, `/sign-in`, `/client/sign-in`, `/api/health`, `/api/v1/health` (no token), capability links `/client/[token]`, `/booking/[token]`, `/sourcing/share/[token]`.
- Client: capability-link viewer and signed-in client routes `/client/sign-in`, `/client/projects`, `/client/projects/[id]`.
- Staff and owner: `/sign-in`, MFA/passkey, workspace routes, approvals, finance, growth, sourcing, follow-ups, settings.
- System: worker/cron (`/api/cron`, `/api/site-scan`), booking API tokens, inbound/outbound webhooks.
- F01–F28 rollout features are in the codebase but **all flags are `off` in production**; any live behavior behind them is not active. Do not treat a source defect behind an off flag as a confirmed live failure.

## 3. Critical journeys

Trace these across lanes without duplicating another lane's checks:

1. Booking → confirmation → client cancel/reschedule → receipt/status.
2. Enquiry/intake → brief → quote → owner approval → send → invoice/income/payment status.
3. Project delivery → client viewer → decision/variation → handover/aftercare.
4. F01–F28 commercial/finance rollout behind `STUDIO_Fxx_MODE` flags (all currently `off`).
5. Owner/staff sign-in → MFA/session/access → workspace → approvals → integrations/security.
6. Public/client capability links, booking API, inbound/outbound webhooks and cron.

## 4. Business objectives and approved methods

Objectives: reliable studio operations with traceable AI-assisted drafting, owner-approved outbound mail, secure client collaboration, trustworthy money/status records, and a controlled F01–F28 rollout.

Approved methods for lane workers:

- Read the assigned sibling skill and this contract before writing.
- Read current source in the workspace at production branch head `c70c672d` (app code same as deployed `b22f525b`), and the prior audit files under `docs/portal-audit/2026-12-17-production/` and `docs/portal-audit/2026-12-17-production-local/`.
- Reuse the lead's live evidence above and the prior audit evidence. Do **not** run builds, dev servers, Playwright, browser tests, network calls/curl, Supabase/Vercel calls, migrations, deploys or app code changes. Do not run load or offensive tests.
- You may run read-only source checks (`git diff`, `code_search`, `read_files`, line-number reads) to verify current code and line references.
- Write only your assigned lane file under `docs/portal-audit/2026-12-17-production-live/lanes/<lane>.md`.
- Do not edit `contract.md`, `REPORT.md`, `delivery-plan.md`, other lane files, or app source. Do not commit or push.

Exclusions and gaps: no authenticated hosted production session; no customer-test accounts; no production runtime logs or analytics export; no real provider sends; no real customer data; no load test; no live visual/assistive-tech review; no backup/restore drill; production RLS/policy state beyond migration history was not tested. Vercel Deployment Checks are empty; production branch metadata and GitHub branch rules were not verified/changed. GitHub Actions hosted runs remain unavailable (account billing lock from prior audit); local CI equivalents passed earlier.

## 5. Findings format

Use one row per finding:

`ID | severity | evidence status | role + route/record | observed vs expected | evidence + environment | user/business impact | fix | owner/dependencies | effort | acceptance check`

- Evidence status: **verified**, **likely (inference)**, **not tested**, or **blocked**.
- Cite a route, file and line, timestamped metric, approved fixture assertion, or lead-collected live result. Never present static inference as a confirmed live failure.
- Severity: **P0** credible severe loss/exposure/operational stop; **P1** core journey blocked or materially wrong; **P2** meaningful friction or recurring operational cost; **P3** minor polish. Effort: **S/M/L**. Keep growth opportunities separate from bugs.

## 6. Reconciliation rules for this audit

- Release gates are now cleared: the eight rollout migrations are verified applied in production, independent sign-off is approved, the promotion hold is cleared, the fresh `b22f525b` build is promoted, and all F01–F28 flags remain `off`. Update `REL-01`, `REL-02`, `REL-03` statuses accordingly (do not leave them as open promotion holds).
- The prior staged-deployment ambiguity (`dpl_DiBWuc` vs `dpl_B2u…`) is resolved: production alias points to promoted `dpl_AEr…` from `b22f525b`.
- App source did not change between `761f8a59`, `b22f525b` and `c70c672d` for feature/runtime code; prior findings remain unless the release-gate/CI/Vercel/manifest files changed them. Reconfirm file/line references against current source and mark closed/reduced where the change actually fixes them.
- Keep the Vercel configuration gaps visible: no Deployment Checks (`checks: []`), prior production branch metadata `main` not re-read/changed, GitHub branch rules/required checks not verified. Do not mark deployment enforcement complete.
- All 28 rollout flags are `off`: features gated by them are not live-active. Findings about those code paths remain open code defects or rollout-readiness risks, not confirmed live failures.

## 7. Lane output requirements

Each lane file must contain:

1. Lane, skill, scope, and evidence limits.
2. Coverage checked and what was not checked.
3. Lead live evidence and prior/local evidence relevant to the lane (do not rerun network/build/tests).
4. A findings table in the exact format above, retaining relevant findings from the prior production audit unless fixed or closed, and marking status changes where confirmed.
5. A short "changes since the prior production audit" note listing anything closed, reduced, newly confirmed or still open, plus the Vercel/live configuration gaps relevant to the lane.

Do not edit shared files or app source. Do not commit. Return a short summary of your lane's top findings and output path.
