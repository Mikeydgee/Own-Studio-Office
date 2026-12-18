# Local Verification Runbook — Own. Studio Desk (Production Branch)

Audit ID: `2026-12-17-production-local`  
Target: production branch `own/followup-release`, HEAD `b22f525b0d5ca2f8ff93e8cbc3f8e708d0b93d0c`  
Mode: local, read-only, **no GitHub Actions**, no production writes, no migrations, no deploys.

This file records the exact GitHub-Actions-free procedure executed in this workspace, the results, the local fixes that were needed, and the manual steps that remain for the owner/reviewer.

## 1. Environment

| Item | Value |
| --- | --- |
| OS | Ubuntu 24.04.5 LTS container (this workspace) |
| Node | `v24.22.1` (package requires Node 24.x) |
| npm | `11.19.1` |
| Hosted env | None; no `.env` files present; loopback fixtures use synthetic credentials |
| GitHub Actions | Not used |
| Production DB / Vercel | Not queried or changed by this run |

On a plain local Mac/Linux machine the only extra one-time browser prerequisite is:

```bash
cd web
npx playwright install --with-deps chromium
```

The `--with-deps` step needs normal package-install rights (sudo on Linux). On this container root was not available, so Chromium system libraries and fonts were unpacked into workspace-local `.local/chromium-root` and `.local/fonts.conf`, and the e2e runs used:

```bash
ROOT="/workspace/chats/b7ba9482bddc1d164868fe09"
export LD_LIBRARY_PATH="$ROOT/.local/chromium-root/usr/lib/x86_64-linux-gnu:$ROOT/.local/chromium-root/lib/x86_64-linux-gnu"
export FONTCONFIG_FILE="$ROOT/.local/fonts.conf"
```

That `.local` workaround is environment-only and untracked; it is not part of the app or required on a normal local machine after `playwright install --with-deps chromium`.

## 2. Local fixes made during the run

1. **Node module resolution fix.** `web/node_modules` was a symlink to `../.audit/prod-761f8a59/web/node_modules`. Turbopack refused to resolve `next/package.json` from that external snapshot root, so `npm run build` failed with `Could not find the Next.js package (next/package.json)`. Fixed with:
   ```bash
   cd web
   unlink node_modules
   npm ci
   ```
   Result: 128 packages installed, 0 vulnerabilities. No tracked source change.
2. **Browser system libraries/fonts fix.** Playwright Chromium binary was downloaded with `npx playwright install chromium`, but the first run failed with missing `libglib-2.0.so.0`, then with missing fontconfig/fonts (`SkFontMgr_FontConfigInterface.cpp: Not implemented`). On this rootless container the libraries/fonts were extracted locally and selected with `LD_LIBRARY_PATH`/`FONTCONFIG_FILE` as shown above. On a normal machine, `npx playwright install --with-deps chromium` handles both.
3. **No missing app env.** The production build and both e2e suites needed no hosted `.env` values. The browser fixtures intentionally refuse to start if `.env`, `.env.local`, `.env.development` or `.env.development.local` exists in `web/`.
4. **Generated manifest change.** The CI-equivalent release gate runs `node ops/verify-release.mjs --write`, which refreshed `ops/release-manifest.json` `commit` from `761f8a59...` to local HEAD `b22f525b...`. `promotionHold`, sign-off, applied migrations and all flags were preserved. This manifest update, the audit artifacts and the test update below were committed in `1a1d48ac`.
5. **Stale manifest assertion fixed in tests.** After the manifest `commit` update, the first full `npm test` run failed one assertion in `web/tests/release-readiness.test.ts`: it expected `commit` `761f8a59...` and got `b22f525b...`. The test now expects `b22f525b0d5ca2f8ff93e8cbc3f8e708d0b93d0c`. No app source changed.

## 3. Exact local commands (GitHub Actions-free)

Run from the repository root unless a `cd web` is shown.

```bash
# 1. One-time install (Node 24.x; no hosted env needed)
cd web
npm ci
npx playwright install --with-deps chromium   # plain machine prerequisite; see container note above

# 2. Build, e2e suites, typecheck and focused release tests
npm run build
npm run test:e2e
npm run test:e2e:signed-in
npm run typecheck
node --experimental-strip-types --test tests/rollout-f01.test.ts tests/release-readiness.test.ts tests/release-verifier.test.ts

# 3. Release gate with Git ancestry and env-flag checks (local equivalent of CI)
cd ..
FLAGS=$(node -e 'console.log(JSON.stringify(Object.fromEntries(Array.from({length:28},(_,i)=>["F"+String(i+1).padStart(2,"0"),"off"]))))')
export RELEASE_REQUIRE_ANCESTRY=1
export RELEASE_CHECK_ENV_FLAGS=1
export RELEASE_ENV_FLAGS="$FLAGS"
node ops/verify-release.mjs --write
node ops/verify-release.mjs --json

# 4. Remaining local CI checks
cd web
npm run db:check
npm test
npm run test:integration:context
```

The `$FLAGS` JSON is the local equivalent of the GitHub repository variable `RELEASE_ENV_FLAGS_JSON` (all F01–F28 are `off`). On a machine that has the variable set elsewhere, the same 28-key JSON is required; an empty value must fail closed.

## 4. Results observed

| Command | Result |
| --- | --- |
| `cd web && npm ci` | Exit 0; 128 packages, 0 vulnerabilities |
| `cd web && npm run build` | Exit 0; Next.js 16.5.1; compile 15.7 s; TypeScript 23.0 s; 6 static pages; all app routes built |
| `cd web && npx playwright test` | Exit 0; **26 passed, 1 skipped** (authenticated staging-only security test), 0 failed; 22.1 s |
| `cd web && npx playwright test --config playwright.signed-in.config.ts` | Exit 0; **32 passed**, 0 skipped, 0 failed; 1.8 m |
| `cd web && npm run typecheck` | Exit 0 |
| Focused release tests | Exit 0; **25 passed**, 0 failed |
| `node ops/verify-release.mjs --write` | Refreshed manifest `commit` to `b22f525b...`; then gate verification reported the human-only errors below (exit 1) |
| `node ops/verify-release.mjs --json` | Exit 1; `ok: false`; no ancestry error; no missing/mismatch env-flag error; errors are only the human gates below |
| `cd web && npm run db:check` | Exit 0; **1 passed**, 0 failed |
| `cd web && npm test` | First run: **695 passed, 1 failed** (`tests/release-readiness.test.ts`: expected `761f8a59...`, got `b22f525b...`). After the stale assertion fix: **696 passed**, 0 failed |
| `cd web && npm run test:integration:context` | Exit 0; **6 passed**, 0 failed |

### Release-gate output (exact errors)

```json
{
  "ok": false,
  "errors": [
    "promotion_held: Promotion is held pending owner approval; clear promotionHold only after the release gate passes.",
    "unapplied_migration: Migration 20261219000000_rollout_helpers.sql is not recorded as applied or explicitly waived.",
    "unapplied_migration: Migration 20261219010000_rollout_reliability_privacy.sql is not recorded as applied or explicitly waived.",
    "unapplied_migration: Migration 20261219020000_rollout_owner_workspace.sql is not recorded as applied or explicitly waived.",
    "unapplied_migration: Migration 20261219030000_rollout_sales_proposals.sql is not recorded as applied or explicitly waived.",
    "unapplied_migration: Migration 20261219040000_rollout_profit_scope.sql is not recorded as applied or explicitly waived.",
    "unapplied_migration: Migration 20261219050000_rollout_delivery_capacity.sql is not recorded as applied or explicitly waived.",
    "unapplied_migration: Migration 20261219060000_rollout_cash_control.sql is not recorded as applied or explicitly waived.",
    "unapplied_migration: Migration 20261219070000_rollout_retention_growth.sql is not recorded as applied or explicitly waived.",
    "sign_off_not_approved: Release sign-off status must be approved.",
    "sign_off_approved_at_missing: Release sign-off approvedAt must be a valid timestamp."
  ],
  "warnings": []
}
```

Local evidence copy: `.audit/local-release-gate.json` (untracked).

## 5. What the local run proved and what it did not

**Proved locally:**
- The production branch builds without GitHub-hosted CI or hosted env variables.
- Both browser suites launch and pass with synthetic loopback fixtures, including accessibility/overflow checks in the public/demo suite and owner/staff/client role flows in the signed-in suite.
- Typecheck and 25 focused release tests pass.
- The remaining local CI checks pass: `npm run db:check` (1 test), `npm test` (696 tests after the stale manifest assertion fix) and `npm run test:integration:context` (6 tests).
- The release gate with Git ancestry and env flags enabled reaches the real release checks and stops only at the three human-only gates (promotion hold, pending sign-off, eight unapplied migrations). It did not stop on missing env data, flag drift, path assumptions or ancestry.
- Six portal-audit lane reports, the lead report and the delivery plan exist on disk under `docs/portal-audit/2026-12-17-production-local/`.

**Not proved locally:**
- Production Supabase migration history, RLS/policy state, backups/PITR and real records were not queried.
- Hosted authenticated UI, real provider sends (Resend, Google Calendar, DeepSeek, Mem0, Vercel), production logs and analytics were not used.
- Browser runs were loopback fixtures, not a live production visual review.
- `npm test`, `npm run db:check` and `test:integration:context` ran against local test fixtures, not production Supabase or hosted services.

## 6. Human-only gates: exact steps to clear the release

Do these by hand with the named people/access. Do not clear the hold until all gates below pass.

### Gate A — Production migrations (owner + DB admin)

1. Get explicit owner approval for the migration window and promotion plan. Keep F01–F28 flags `off` and `promotionHold: true` until the release gate passes.
2. Back up production Supabase (or confirm a fresh backup/PITR point) before any schema change.
3. In production Supabase, read the applied migration history read-only and confirm:
   - the latest applied baseline is `20261218085500_owner_saved_client_search.sql`;
   - the eight migrations below are not yet applied (or record their true state if already applied outside this manifest).
4. Apply these migrations in order in the approved window:
   1. `20261219000000_rollout_helpers.sql`
   2. `20261219010000_rollout_reliability_privacy.sql`
   3. `20261219020000_rollout_owner_workspace.sql`
   4. `20261219030000_rollout_sales_proposals.sql`
   5. `20261219040000_rollout_profit_scope.sql`
   6. `20261219050000_rollout_delivery_capacity.sql`
   7. `20261219060000_rollout_cash_control.sql`
   8. `20261219070000_rollout_retention_growth.sql`
5. Only after confirming all eight applied successfully, record their hashes in `ops/release-manifest.json` under `appliedMigrations`. The manifest already contains each file's SHA-256 in `migrations`. Run this from repo root after the migrations are confirmed applied:
   ```bash
   node -e 'const fs=require("fs"); const p="ops/release-manifest.json"; const m=JSON.parse(fs.readFileSync(p,"utf8")); for (const [n,h] of Object.entries(m.migrations)) if (n.startsWith("20261219")) m.appliedMigrations[n]=h; m.appliedMigrations=Object.fromEntries(Object.entries(m.appliedMigrations).sort(([a],[b])=>a.localeCompare(b))); fs.writeFileSync(p, JSON.stringify(m,null,2)+"\n");'
   ```
   Confirm with: `git diff -- ops/release-manifest.json` (eight new applied entries, sorted) and `node -e 'const m=require("./ops/release-manifest.json"); console.log(Object.keys(m.appliedMigrations).length, Object.keys(m.migrations).length)'` (expect `137 137` when all other state is unchanged).
6. Run `cd web && npm run db:check` and the focused release tests locally to confirm the migration files still match manifest hashes.

### Gate B — Independent sign-off (release lead + independent reviewer)

1. Release lead John and an independent reviewer (not John) complete review of the evidence, migrations, staging checks and open findings.
2. In `ops/release-manifest.json`, edit `signOff`:
   - `reviewer`: the real independent reviewer's name (must differ from `releaseLead` John);
   - `status`: `"approved"`;
   - `approvedAt`: a real ISO-8601 timestamp, e.g. `"2026-12-18T10:00:00Z"`.
3. Do not invent approval or use the automatic placeholder reviewer name. The audit cannot supply this approval.

### Gate C — Promotion hold and deployment alignment (owner + Vercel/GitHub admin)

1. Do **not** promote the existing staged deployment `dpl_DiBWucUZ4GRyHZh4WPnxPpG9skrs`; it was built with old live flags and must be replaced.
2. After Gates A and B pass, rebuild a fresh candidate from the approved commit on `own/followup-release` with production env flags `off` (or approved staging settings), then test staging with `shadow`/`pilot` as approved.
3. Configure Vercel Deployment Checks/required checks and GitHub branch rules so a failed release gate blocks promotion (residual REL-02), and set the Vercel production branch to `own/followup-release` instead of the prior `main` metadata (REL-03).
4. Run the release gate locally first:
   ```bash
   FLAGS=$(node -e 'console.log(JSON.stringify(Object.fromEntries(Array.from({length:28},(_,i)=>["F"+String(i+1).padStart(2,"0"),"off"]))))')
   RELEASE_REQUIRE_ANCESTRY=1 RELEASE_CHECK_ENV_FLAGS=1 RELEASE_ENV_FLAGS="$FLAGS" node ops/verify-release.mjs --json
   ```
   Expected before promotion: it still reports `promotion_held` only (and zero other errors) if Gates A/B are complete and flags match.
5. With explicit owner promotion approval, edit `ops/release-manifest.json`:
   - set `promotionHold` to `false`;
   - update `promotionDecision` to the real decision and date;
   - keep `productionFlags` and `flagDefaults` matching actual Vercel env flags (all `off` until approved rollout).
6. Promote the freshly built candidate through Vercel, then update `ops/release-manifest.json` `liveSha`, `parentDeployment` and `candidateDeployment` to the promoted record and keep the previous promoted deployment recorded for rollback. Run the gate again; it must exit 0.
7. Do not enable F01–F28 live flags, send provider mail, or spend money without the separate owner approvals listed in `delivery-plan.md`.

### Optional post-gate verification

```bash
# From repo root after completing Gates A-C
node ops/verify-release.mjs --json   # expect {"ok": true, "errors": [], ...}
```

The audit did not perform any of Gates A–C and made no production change.
