# Release and rollback runbook

How a Studio Desk change reaches production, and how to return to the last
good release safely. Never put tokens or keys in a file, a command or chat.

## Release order

1. Open a pull request. CI runs `verify` (migrations on a clean Postgres,
   tests, context integration, typecheck and build) and `release-gate`.
2. Apply additive database migrations to production before the new code needs
   them. Keep new columns and functions compatible with the previous app
   version so a rollback remains possible.
3. Merge the pull request into `main`. Vercel builds the production
   deployment from `main`.
4. Promote that deployment to the production domain. Check the alias points to
   the new deployment.
5. Verify live: `GET /api/health` returns `{"ok":true}`; `/book` and
   `/sign-in` load; `/robots.txt` and `/sitemap.xml` return 200; private
   routes still send `X-Robots-Tag: noindex, nofollow`.
6. Update `ops/release-manifest.json` (`commit`, `liveSha`, deployment ids,
   migrations) and `web/tests/release-readiness.test.ts`. Merge that manifest
   pull request.

`ops/release-manifest.json` and the release test must match the live
deployment after every promotion.

## Release gate

`.github/workflows/web-ci.yml` runs `release-gate` on pull requests and now on
every push to `main` (BQ-26). The gate needs the repository variable
`RELEASE_ENV_FLAGS_JSON` with the live `F01`-`F28` values. It runs
`node ops/verify-release.mjs --write` and then `node ops/verify-release.mjs`
with ancestry and environment flag checks on.

## Admin setup still needed

These settings are in provider dashboards, not in the repository. An owner or
admin must apply them.

- **Vercel Deployment Checks:** Project → Settings → Deployment Checks. Add
  checks that must pass before production promotion (for example the CI
  workflow). Confirm that a failed check blocks promotion.
- **GitHub branch protection for `main`:** require a pull request before
  merging, require the `verify` and `release-gate` checks, and block force
  pushes. If the plan allows, require review and dismiss stale approvals.
- **Repository variable:** confirm `RELEASE_ENV_FLAGS_JSON` exists under
  Settings → Secrets and variables → Actions → Variables. If it is missing or
  out of date, the release gate fails on purpose.

Until these are configured, the release gate still runs and reports, but a
manual promotion is not blocked by the provider.

## Roll back the app

1. Open **Vercel → project → Deployments**. Find the last deployment that
   served production before the fault.
2. Use **Promote to Production** on that deployment (or `vercel promote` with
   the deployment URL). This moves the production alias back. Do not delete
   the bad deployment; keep it for diagnosis.
3. Confirm the production alias points to the chosen deployment.
4. Check `GET /api/health` returns `{"ok":true}`, then check the affected
   flow.
5. If the fault involves a feature flag, set `STUDIO_Fnn_MODE` to `shadow` or
   `off` in Vercel Production and redeploy. Modes are `off`, `shadow`, `pilot`
   and `live`; a missing value means `off`.
6. Record the rollback and the next fix in the release record.

## Roll back a database change

Prefer a forward fix. Do not drop columns or tables in a hurry.

- Turn the related feature flag off and roll back the app first.
- Write a new migration that repairs or reverses the change without losing
  data. Apply it and verify.
- Never edit a migration file that is already applied: the manifest records
  its SHA-256 hash and the release gate rejects a modified applied file.
- Restore from backup only under the steps in
  [backup-restore.md](backup-restore.md).

## Rollback drill record

| Date | Drill | Result | Notes and follow-up |
| --- | --- | --- | --- |
| 2026-12-23 | Tabletop walkthrough of alias rollback and flag-off steps | Complete | Deployment promotion path and previous deployment list reviewed. No live alias moved for the drill. |
| Pending | Live alias rollback and re-promote on production | Not run | Needs Vercel access. Record the date, elapsed time and any surprise here when done. |
