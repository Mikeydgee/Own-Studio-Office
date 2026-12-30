# Portal Audit Contract — Own. Studio Desk (Production, Local Release Verification)

Audit ID: `2026-12-17-production-local`  
Lead: Buffy (Freebuff), using `portal-audit-lead` and the six sibling lane skills.  
Started: 2026-12-17T18:00Z  
Default mode: **read-only**. No GitHub Actions, no production writes, no migrations, no deploys, no external effects, no load tests, no exploits, and no secrets in findings.

## 1. Target and revision

| Item | Value |
| --- | --- |
| Product | Own. Studio Desk for the web (Next.js app in `web/`) |
| Vercel project | `own-studio-desk` (`prj_bQ8O1yKvzjyNAHsZAIZJ401Mbsdv`), team `Own Studio Desk` (`team_1sKRuWi5KlelljPM1EocRdKm`) |
| Production URL | https://own-studio-desk.vercel.app/ |
| Repository | `Mikeydgee/Own-Studio-Office` |
| Production branch under audit | `own/followup-release` |
| Local candidate revision | `b22f525b0d5ca2f8ff93e8cbc3f8e708d0b93d0c` (working tree HEAD) |
| Previously audited candidate revision | `761f8a597f7d6280990175f62c4d9eff40638b29` |
| Live/promoted SHA in manifest | `bc8ac733e9d063d6d4c99c39a21646018b1fec18` |
| Parent promoted deployment | `dpl_B2uBdtzW7TmzhQA45HUu8JZheqBs` |
| Staged candidate deployment | `dpl_DiBWucUZ4GRyHZh4WPnxPpG9skrs` (built with old live flags; do not promote) |
| Release manifest | `ops/release-manifest.json` — `promotionHold: true`, 137 migrations, 129 applied, F01–F28 defaults and recorded production flags all `off`, sign-off pending |
| Prior production audit | `docs/portal-audit/2026-12-17-production/` (9 artifacts; full evidence for findings unchanged by HEAD) |

The target for this run is the production branch `own/followup-release` at local HEAD `b22f525b`, which adds the release-gate hardening and the prior audit artifacts on top of `761f8a59`. The production DB was not queried. No deployment or migration was made.

## 2. Local verification already completed by the lead

Environment: Ubuntu 24.04 container, Node `v24.22.1`, npm `11.19.1`, no GitHub Actions, no hosted credentials, no `.env` files.

| Check | Command | Result |
| --- | --- | --- |
| Lockfile install | `cd web && npm ci` | Passed; 128 packages, 0 vulnerabilities. Replaced the stale `web/node_modules` symlink into `.audit` with a real local install so Turbopack can resolve `next/package.json`. |
| Production build | `cd web && npm run build` | **Passed**; Next.js 16.5.1, compiled in 15.7 s, TypeScript 23.0 s, 6 static pages generated, all app routes built. |
| Public/demo e2e | `cd web && npx playwright test` | **Passed**; 26 passed, 1 skipped (authenticated staging-only security test), 0 failed. Covers sign-in, sample workspace, mobile shell, quick add, work queue, follow-ups, Robin home, scoped search and security redirect at 320/390/768/1440 px with axe checks. |
| Signed-in loopback e2e | `cd web && npx playwright test --config playwright.signed-in.config.ts` | **Passed**; 32 passed, 0 skipped, 0 failed. Covers owner/staff/client fixtures, MFA/email code, chat file, navigation context, project role journey, public booking, Robin intake/client email, work activity return and mobile shortcut. |
| Release gate | `cd web && npm ci` then root: set all F01–F28 to `off`; `RELEASE_REQUIRE_ANCESTRY=1 RELEASE_CHECK_ENV_FLAGS=1 RELEASE_ENV_FLAGS="$FLAGS" node ops/verify-release.mjs --write` then `node ops/verify-release.mjs --json` | **Expected fail at human-only gates**; exit 1. `write` updated manifest `commit` to `b22f525b`; ancestry from live `bc8ac733` to candidate passes; all-key env flag comparison passes (no missing/mismatch error). Errors are exactly: `promotion_held`; eight `unapplied_migration` for `20261219000000`–`20261219070000_rollout_*.sql`; `sign_off_not_approved`; `sign_off_approved_at_missing`. |
| Focused release tests | `node --experimental-strip-types --test tests/rollout-f01.test.ts tests/release-readiness.test.ts tests/release-verifier.test.ts` | **Passed**; 25 passed, 0 failed. |
| Typecheck | `cd web && npm run typecheck` | **Passed**; exit 0. |

Container-only browser setup: the container has no root, so Chromium system libraries and fonts were extracted into workspace-local `.local/chromium-root` and `.local/fonts.conf` and selected with `LD_LIBRARY_PATH` and `FONTCONFIG_FILE`. On a normal local machine, run `cd web && npx playwright install --with-deps chromium` once instead. This is an environment prerequisite, not an app change.

## 3. Roles and critical journeys

Roles: anonymous visitor; client (capability link and signed-in viewer); staff; owner; system worker/cron; booking API token and webhook consumers.

Trace these journeys across lanes without re-running another lane's checks:
1. Booking → confirmation → client cancel/reschedule → receipt/status.
2. Enquiry/intake → brief → quote → owner approval → send → invoice/income/payment status.
3. Project delivery → client viewer → decision/variation → handover/aftercare.
4. F01–F28 commercial/finance rollout behind `STUDIO_Fxx_MODE` flags.
5. Owner/staff sign-in → MFA/session/access → workspace → approvals → integrations/security.
6. Public/client capability links, booking API, inbound/outbound webhooks and cron.

## 4. Business objectives and approved methods

Objectives: reliable studio operations with traceable AI-assisted drafting, owner-approved outbound mail, secure client collaboration, trustworthy money/status records, and a controlled F01–F28 rollout.

Approved methods for lane workers:
- Read the assigned sibling skill and this contract.
- Read current source at repo root and the prior audit files under `docs/portal-audit/2026-12-17-production/`.
- Reuse the lead's local verification evidence above. Do **not** run builds, dev servers, Playwright, migrations, network calls, deploys or app code changes.
- You may run read-only source checks (for example `git diff 761f8a59..HEAD -- <path>` and `code_search`) to confirm what changed since `761f8a59`.
- Write only your assigned lane file under `docs/portal-audit/2026-12-17-production-local/lanes/`.

Exclusions and gaps: no authenticated hosted production session; no production Supabase/DB/RLS/migration query; no hosted logs or analytics export; no live provider sends; no real customer data; no load test; browser tests were loopback fixtures only, not a live production visual review. Production still serves the held/previous deployment and flags in the manifest are `off`.

## 5. Findings format

Use one row per finding with these columns:

`ID | severity | evidence status | role + route/record | observed vs expected | evidence + environment | user/business impact | fix | owner/dependencies | effort | acceptance check`

Evidence status: **verified**, **likely (inference)**, **not tested**, or **blocked**. Cite a route, file and line, timestamped metric, approved fixture assertion, or local command result. Do not present static inference as a live failure.

Severity: **P0** credible severe loss/exposure/operational stop; **P1** core journey blocked or materially wrong; **P2** meaningful friction or recurring operational cost; **P3** minor polish. Effort: **S/M/L**. Keep growth opportunities separate from bugs.

## 6. Lane output requirements

Each lane file must contain:
1. Lane, skill, scope, and evidence limits.
2. Coverage checked and what was not checked.
3. Local verification checks relevant to the lane (using the lead's results; do not rerun).
4. A findings table in the format above, retaining the relevant findings from the prior production audit unless fixed at HEAD, and marking status changes since `761f8a59` where confirmed.
5. A short "changes since 761f8a59 / follow-up" note listing anything closed, reduced, or still open.

Do not edit `contract.md`, `REPORT.md`, `delivery-plan.md`, other lane files, or app source. Do not commit. Return a short summary of your lane's top findings and output path.
