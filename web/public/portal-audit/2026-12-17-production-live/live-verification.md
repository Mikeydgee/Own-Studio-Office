# Live Verification — Own. Studio Desk Production Live Audit (`2026-12-17-production-live`)

**Target:** production branch `own/followup-release` at `c70c672d7a9370552bdbe322eb56cd17739a59dc`; deployed/promoted revision `b22f525b0d5ca2f8ff93e8cbc3f8e708d0b93d0c`; live deployment `dpl_AErMZYjzKkTKZj7bkdnr4xYGQDUg` (READY, `PROMOTED`); URL https://own-studio-desk.vercel.app/  
**Mode:** Read-only. No production writes, migrations, deploys, promotions, provider sends, customer data, load tests or exploits.  
**Report:** [REPORT.md](REPORT.md) · **Contract:** [contract.md](contract.md) · **Delivery plan:** [delivery-plan.md](delivery-plan.md)

## 1. Deployment and alias state

| Check | Result |
| --- | --- |
| Production alias | `own-studio-desk.vercel.app` resolves to `dpl_AErMZYjzKkTKZj7bkdnr4xYGQDUg` (verified 2026-12-17T20:01Z) |
| Deployment state | READY, `readySubstate: PROMOTED`, target production, built from `own/followup-release@b22f525b` |
| Production branch head | `c70c672d` — adds only `ops/release-manifest.json`, `web/tests/release-readiness.test.ts` and audit documents on top of `b22f525b` |
| App/runtime diff | `git diff --name-only b22f525b..c70c672d -- web/app web/lib web/components web/supabase web/package.json web/next.config.ts web/vercel.json .github` returned no files |
| Post-promotion push | Pushing `c70c672d` to `own/followup-release` created no new Vercel deployment; latest production-branch deployment remains `dpl_AEr…` |
| Rollback records | Prior promoted `dpl_B2uBdtzW7TmzhQA45HUu8JZheqBs` (`bc8ac733`); old staged `dpl_DiBWucUZ4GRyHZh4WPnxPpG9skrs` (`761f8a59`) was not promoted |

## 2. Release state and migration history

| Check | Result |
| --- | --- |
| Release manifest | `commit`/`liveSha` = `b22f525b…`; `parentDeployment`/`candidateDeployment` = `dpl_AEr…`; `promotionHold: false`; 137 migrations, 137 applied, 0 waived; `flagDefaults` and `productionFlags` F01–F28 all `off`; sign-off `approved` (release lead John, reviewer Mike Grant, `approvedAt: 2026-12-17T19:56:10Z`) |
| Production Supabase migration history (read-only) | Project `uxfiadudskvwpvwztozo`: all 137 Studio Desk migration names present, including `20261219000000_rollout_helpers.sql` through `20261219070000_rollout_retention_growth.sql`; no customer records read |
| Release gate | `RELEASE_REQUIRE_ANCESTRY=1 RELEASE_CHECK_ENV_FLAGS=1 RELEASE_ENV_FLAGS="$FLAGS" node ops/verify-release.mjs --json` with all 28 flags `off`: exit `0`, `ok: true`, no errors or warnings |
| Focused release tests | `cd web && node --experimental-strip-types --test tests/rollout-f01.test.ts tests/release-readiness.test.ts tests/release-verifier.test.ts`: 25 passed, 0 failed |
| Production env (non-secret view) | `STUDIO_F01_MODE`…`STUDIO_F28_MODE` = `off`; `STUDIO_DEMO_ENABLED` = `false`; six existing feature switches = `true`; Web Analytics enabled; one Vercel cron `/api/site-scan` daily at 08:00 UTC |
| Prior local verification retained | At `b22f525b`: `npm ci` (128 packages, 0 vulnerabilities), `npm run build`, 26 public/demo + 32 signed-in Playwright tests (axe/overflow at 390/768/1440 px), typecheck, `db:check`, 696 unit tests, 6 context integration tests passed on loopback fixtures; not rerun in this live audit |

## 3. Anonymous live checks (2026-12-17T20:01Z–20:03Z)

| Surface | Result |
| --- | --- |
| `GET /` | `307` to `/sign-in`; headers include nonce CSP (`script-src 'self' 'nonce-…' 'strict-dynamic'`, `frame-ancestors 'none'`, `form-action 'self'`), HSTS `max-age=31536000`, `x-content-type-options: nosniff`, `x-frame-options: DENY`, `referrer-policy: no-referrer`, permissions-policy, COOP/CORP `same-origin`, `cache-control: private, no-cache, no-store`, `x-robots-tag: noindex, nofollow` |
| `GET /sign-in` | `200`; HTML 12,228 B; title `Own. Studio Desk`; description `Private workspace for Own. Interior Design`; robots `noindex, nofollow`; warm TTFB 0.177–0.195 s (n=3); 14 `/_next` JS/CSS assets; raw asset sum 798,707 B (no `Accept-Encoding`); compressed HTML 3,092 B |
| `GET /book` | `200`; HTML 15,635 B; same private metadata; no canonical, Open Graph, Twitter or privacy link; warm TTFB 0.313–0.671 s (n=3); 14 assets; raw asset sum 791,335 B; compressed HTML 3,682 B |
| `GET /client/sign-in` | `200`; HTML 12,377 B; same private metadata; warm TTFB 0.156–0.174 s (n=3) |
| `GET /api/health` | `200`, `{"ok":true}` (11 B) |
| `GET /api/v1/health` (no token) | `401` JSON (116 B); `www-authenticate: Bearer`; `x-studio-api-version: v1`; `x-ratelimit-limit: 30`; `x-ratelimit-remaining: 29`; `x-ratelimit-reset: 60`; `cache-control: no-store` |
| `GET /preview` | `404` |
| `GET /robots.txt` | `404` |
| `GET /sitemap.xml` | `404` |
| `GET /manifest.webmanifest` | `200`; name `Own. Studio Desk`, short name `Studio Desk`, `lang: en-GB`, standalone |
| Deployment-specific hosts | `*-own-studio-desk.vercel.app` are not anonymously comparable; alias evidence above comes from the Vercel API |

**Prior live comparison (`761f8a59`, 15:13–15:20Z):** `/book` warm TTFB 0.665–0.684 s and cold 2.264 s; `/sign-in` 0.219–0.311 s; both public pages transferred ≈255 KB compressed including ≈21 KB owner-chat JS/CSS; prior `/book` HTML offered 10:00/14:00 on 25 and 28 Dec 2026. Current source is unchanged; the current live run did not re-parse slot dates or re-fetch asset contents.

## 4. Vercel configuration gaps (confirmed or unverified)

| Item | Evidence | Status |
| --- | --- | --- |
| Vercel Deployment Checks | `VERCEL_LIST_DEPLOYMENT_CHECKS` for `dpl_AEr…` returned `checks: []` | **Gap:** no required Deployment Checks; promotion can bypass release gate/browser checks |
| Vercel production branch metadata | Prior production audit recorded Git-link `productionBranch: main`; current connected tool output was truncated before that field | **Unverified gap:** not re-read or changed this run; verify/set to `own/followup-release` |
| GitHub required checks / branch rules | Not verified; prior audit recorded GitHub Actions account billing lock | **Gap:** hosted CI/browser runs unavailable; branch protection unverified |
| Vercel plan / scheduler | Project/team metadata shows `hobby`; `web/README.md` requires commercial-use plan; `/api/cron` relies on pg_cron every 12 min plus external `/api/health` monitor | **Open risk (`OPS-05`):** commercial plan or signed exception; monitor presence unverified |
| Web Analytics | Project feature enabled, but app has no analytics/Speed Insights dependency, component or funnel events; no dataset exported | **Open (`MEA-01`/`GA-01`):** switch alone does not measure traffic or conversion |

## 5. Limits and user-only blockers

- No authenticated hosted production session or customer-test accounts: signed-in owner/staff/client journeys, MFA/passkey, approvals, finance, growth, sourcing, follow-ups and client viewer were not exercised live.
- No hosted visual/keyboard/screen-reader/zoom/mobile review; prior loopback Playwright/axe/overflow evidence is local fixture evidence only.
- No runtime logs, Web Analytics/Speed Insights export, RUM/Core Web Vitals, live `/api/cron` run, pg_cron state, provider sends, production RLS/policy/customer data, backup/PITR query or restore drill, load test or offensive test.
- All F01–F28 flags are `off`; rollout-gated defects are code/rollout-readiness findings, not active live failures.
- User-only actions: Vercel/GitHub admin configuration and billing access; authorised hosted accounts/logs/analytics; owner decisions on accepted-fee/VAT definitions, F16 wire-or-retire, closure dates, preview credential isolation/rotation, commercial plan/risk acceptance, `/book` crawl/privacy/analytics approval, backup RPO/RTO and any flag enablement or growth spend/publish/contact.

## 6. Reproduce the local release checks

```bash
FLAGS=$(node -e 'console.log(JSON.stringify(Object.fromEntries(Array.from({length:28},(_,i)=>["F"+String(i+1).padStart(2,"0"),"off"]))))')
RELEASE_REQUIRE_ANCESTRY=1 RELEASE_CHECK_ENV_FLAGS=1 RELEASE_ENV_FLAGS="$FLAGS" node ops/verify-release.mjs --json
cd web && node --experimental-strip-types --test tests/rollout-f01.test.ts tests/release-readiness.test.ts tests/release-verifier.test.ts
cd .. && git diff --check
```

Expected: release gate exit `0` with `ok: true`; 25 focused tests pass; diff check clean. No production mutation is performed by these commands.
