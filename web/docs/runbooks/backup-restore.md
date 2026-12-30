# Backup and restore runbook

How the Own. Studio Desk recovers when data is lost, corrupted or changed by
mistake. Never paste secrets, keys or customer records into tickets or chat.

## Targets

| Item | Target | Current evidence |
| --- | --- | --- |
| Recovery point objective (RPO) | **24 hours** with the Supabase daily backup. Lower only if the owner enables point-in-time recovery (PITR) on the hosted Supabase project. | Hosted backup/PITR settings are owner-only and **not verified here**. |
| Recovery time objective (RTO) | **4 hours** for a full restore to a working Desk. | No timed hosted drill yet; see the drill record below. |
| Local migration replay | All migrations apply from scratch in order. | Verified locally on 30 Dec 2026: `npm run db:check` passes (all 169 migrations apply, PGlite). |

## What holds the data

- **Supabase project (Postgres + Auth + Storage):** every Desk table, RLS
  policy, RPC, the `auth.users` logins, passkeys/TOTP factors and any storage
  objects. Apply migrations only with the numbered files in
  `web/supabase/migrations/`.
- **Vercel project:** application code and environment variables (write-only
  in the Desk). Production credentials must exist only in the Production
  environment; preview deployments must use staging credentials.
- **Provider accounts (Resend, Google, Vercel, Mem0):** outbound email, calendar
  and deployment settings. Their own backups are separate.

## Restore a Supabase database

1. **Stop new work and writes.** Set `STUDIO_F01_MODE=off` (and any other
   `STUDIO_Fnn_MODE` that is `pilot` or `live`) to `off` in Vercel, or disable
   the pg_cron job that calls `/api/cron`. If the loss was caused by a
   compromise, also rotate `SUPABASE_SECRET_KEY`, the publishable key,
   `RESEND_API_KEY`, `CRON_SECRET` and the Vercel access token first (see
   `incident-response.md`).
2. **Choose the recovery point.** In the Supabase dashboard open
   **Database → Backups** (daily backups) or **Database → Point in Time**
   (PITR, if enabled). Pick the latest time before the bad change. Record the
   chosen timestamp in the incident log.
3. **Restore.** Prefer restoring to a **new Supabase project** so the existing
   project stays untouched until the restore is checked. Copy the project URL,
   publishable key and secret key into Vercel **Production** variables
   (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`,
   `SUPABASE_SECRET_KEY`), then redeploy.
4. **Check schema version.** Compare `supabase_migrations.schema_migrations`
   (or the applied migration list) with `ops/release-manifest.json`. If the
   backup is behind the code, apply only the missing numbered migrations in
   order from `web/supabase/migrations/`. Do not edit applied migration files.
5. **Check Auth.** In **Authentication → Users** confirm the expected members
   exist and are not banned. Ask members to sign in again if sessions were
   restored stale; as a last resort the owner can park and unpark an account
   on `/accounts` or end sessions in **Integrations → Access review**.
6. **Point the Desk at the restored project.** If the new project replaced the
   old one, update Domain/DNS and any webhooks (Resend, Google Calendar
   callbacks) that name the Supabase URL. Confirm **Integrations → Vercel
   settings** still shows the intended project.
7. **Verify before re-enabling work.**
   - `/api/health` returns `200`.
   - `/api/cron` returns `ok: true` on a manual run with the cron secret.
   - Owner signs in with MFA and opens `/accounts`, `/today`, `/bookings`,
     `/enquiries`, `/finance`, `/projects`, `/client-links` previews.
   - A test booking on staging (never production) queues one task and one
     email preview, and sends nothing without owner approval.
8. **Re-enable** feature flags one at a time and watch the first worker run.

## Restore one table or one row

Use the same backup/PITR snapshot in a scratch project, export only the
affected rows with `COPY`, then insert them with the service role in a single
transaction after checking foreign keys. Do not disable RLS in production.

## Roll back the application (Vercel)

1. Open the Vercel project → **Deployments**, find the last known-good
   deployment, and **Promote to Production** (or **Instant Rollback**).
2. Check `/api/health` and sign in at `/`.
3. If the rollback needs an earlier migration state, restore the database from
   the backup taken before that deployment; do not run down-migrations by hand.

## Turn a feature off without a deploy

Set `STUDIO_Fnn_MODE=off` for the feature (for example `STUDIO_F24_MODE`,
`STUDIO_F27_MODE`, `STUDIO_F28_MODE`) in Vercel and redeploy. Flags can only
narrow access; `off` hides the feature for every role.

## Restore drill record

| Date | Environment | What was exercised | Result | Follow-up |
| --- | --- | --- | --- | --- |
| 2026-12-30 | Local (PGlite) | Every migration applies from an empty database in order (`npm run db:check`, 169 migrations). | Pass. | None. |
| — | Hosted staging/production | Supabase backup or PITR restore to a scratch project, timed against the 4-hour RTO, then sign-in and booking smoke check. | **Not run yet — owner action.** Hosted Supabase access is not available to the audit workspace. | Owner records date, recovery point, duration and result here after the first drill. |

Repeat the hosted drill at least every 6 months and after any change to the
Supabase plan or backup settings.
