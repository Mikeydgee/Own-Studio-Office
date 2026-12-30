# Backup and restore runbook

How the Own. Studio Desk recovers when data is lost, corrupted or changed by
mistake. This runbook covers the Studio Desk production data in Supabase
project `uxfiadudskvwpvwztozo`. The Vercel app is stateless; its code and
migrations live in this GitHub repository. Never paste secrets, keys, customer
records or database dumps into tickets, Git or chat.

## Recovery targets

Owner decision, 23 December 2026:

| Item | Target | Current evidence |
| --- | --- | --- |
| Recovery point objective (RPO) | **24 hours** with the Supabase daily backup. Lower only if the owner enables point-in-time recovery (PITR) on the hosted Supabase project. | Hosted backup/PITR settings are owner-only and **not verified here**. |
| Recovery time objective (RTO) | **4 hours** for a full restore to a working Desk, including verify and smoke test on staging. | Tabletop walkthrough on 23 Dec 2026; no timed hosted restore drill yet (see the drill record below). |
| Local migration replay | All migrations apply from scratch in filename order. | Verified locally on 30 Dec 2026: `npm run db:check` passes (PGlite). |

Check **Supabase Dashboard → Database → Backups** before you rely on these
targets. The plan sets the backup schedule. Point-in-time recovery (PITR) is a
separate add-on. If daily backups or PITR are not enabled, record that gap and
ask the owner to enable them. Do not assume that a backup exists.

## What must be restored

- **Supabase project (Postgres + Auth + Storage):** every Desk table, RLS
  policy, RPC and schema in `public`, `studio_private` and `studio_cron`; the
  `auth.users` logins, passkeys/TOTP factors and active sessions; and storage
  objects in the `studio-files` bucket. Check whether the elected plan backs up
  Storage. If not, keep the source files elsewhere. Apply migrations only with
  the numbered files in `web/supabase/migrations/`.
- **Project-level Auth settings are not fully copied by a database restore:**
  the magic-link email template
  (`web/supabase/templates/magic-link.html`), passkey relying-party ID and
  origins, allowed redirect URLs and SMTP settings. Re-apply them from the
  README and [passkey-rollout.md](passkey-rollout.md).
- **Vercel project:** application code and environment variables (write-only
  in the Desk). Production credentials must exist only in the Production
  environment; preview deployments must use staging credentials.
- **Provider accounts (Resend, Google Calendar, Vercel, Mem0, the AI
  provider):** outbound email, calendar, deployment and memory settings. Their
  own backups are separate.

## Restore to staging first

1. Write down the start time, the incident or request, and the backup or PITR
   time you will restore to. Pick the latest backup before the incident, or the
   PITR timestamp.
2. Open **Supabase Dashboard → Database → Backups** (or **Database → Point in
   Time** for PITR, if enabled). Record the chosen timestamp in the incident
   log.
3. Restore into a **new Supabase project** or a dedicated staging project.
   Never restore over production first.
4. Apply any migration that the backup predates. Migrations are in
   `web/supabase/migrations` in filename order. `ops/release-manifest.json`
   records the hash of each applied file. Do not edit a migration that has
   already been applied.
5. Verify the schema. Run read-only SQL, for example:

   ```sql
   select count(*) as public_tables from information_schema.tables where table_schema = 'public';
   select column_name from information_schema.columns
     where table_name = 'studio_bookings'
       and column_name in ('enquiry_id', 'source', 'consent_at', 'consent_version')
     order by column_name;
   select jobname, schedule, active from cron.job order by jobname;
   select count(*) as runs_today from public.studio_runs where started_at > now() - interval '1 day';
   ```

6. Re-apply Auth settings on the restored project (see What must be restored):
   the magic-link template (`web/supabase/templates/magic-link.html`), passkeys
   (disable until the staging check passes), site URL, redirect URLs and SMTP.
   In **Authentication → Users** confirm the expected members exist and are not
   banned. Ask members to sign in again if sessions were restored stale; as a
   last resort the owner can park and unpark an account on `/accounts` or end
   sessions in **Integrations → Access review**.
7. Point the staging Vercel project at the restored Supabase URL and keys.
   Keep the values in Vercel environment variables only.
8. Smoke test: `GET /api/health` returns 200, `/sign-in` sends a code, an owner
   signs in with MFA, `/book` shows open slots, `/api/cron` returns `ok: true`
   on a manual run with the cron secret, and a project opens. A test booking on
   staging (never production) queues one task and one email preview and sends
   nothing without owner approval.

## Restore to production

Use this only on the owner's instruction.

1. **Stop new work and writes.** Tell staff that the Desk is read-only or
   paused. Set `STUDIO_F01_MODE=off` (and any other `STUDIO_Fnn_MODE` that is
   `pilot` or `live`) to `off` in Vercel and redeploy, or stop the scheduled
   work:

   ```sql
   select cron.unschedule('desk-worker-12m');
   ```

   If the loss was caused by a compromise, rotate the exposed credentials first
   (see [incident-response.md](incident-response.md)).
2. Restore the chosen backup or PITR point to the production project.
3. Repeat the schema and Auth checks above.
4. If the new project replaced the old one, update Domain/DNS and any webhooks
   (Resend, Google Calendar callbacks) that name the Supabase URL. Confirm
   **Integrations → Vercel settings** still shows the intended project.
5. Re-schedule the worker (see [operations.md](operations.md)) and confirm one
   run completes.
6. Promote the current known-good deployment if needed (see
   [release-rollback.md](release-rollback.md)).
7. Confirm `GET /api/health` returns 200 and `{"ok":true}`. Run the smoke test.
8. Re-enable feature flags one at a time and watch the first worker run.
9. Record the restore time, data lost since the backup, and the follow-up
   actions.

## Restore one table or one row

Use the same backup/PITR snapshot in a scratch project, export only the
affected rows with `COPY`, then insert them with the service role in a single
transaction after checking foreign keys. Do not disable RLS in production.

## Roll back the application (Vercel)

1. Open the Vercel project → **Deployments**, find the last known-good
   deployment, and **Promote to Production** (or **Instant Rollback**). See
   [release-rollback.md](release-rollback.md).
2. Check `/api/health` and sign in at `/`.
3. If the rollback needs an earlier migration state, restore the database from
   the backup taken before that deployment; do not run down-migrations by hand.

## Turn a feature off without a deploy

Set `STUDIO_Fnn_MODE=off` for the feature (for example `STUDIO_F24_MODE`,
`STUDIO_F27_MODE`, `STUDIO_F28_MODE`) in Vercel and redeploy. Flags can only
narrow access; `off` hides the feature for every role.

## Verification checklist

- [ ] Backup or PITR time is recorded and is before the incident.
- [ ] Restore was made into a new or staging project first.
- [ ] Every migration after the backup is applied; hashes match the manifest.
- [ ] Auth template, passkeys, URL settings, redirect URLs and SMTP are
      re-applied.
- [ ] Owner sign-in with MFA works; `/book` shows open slots and one project
      page loads.
- [ ] `GET /api/health` returns 200 and `/api/cron` returns `ok: true`.
- [ ] The worker run completes after `desk-worker-12m` is scheduled again.
- [ ] Secrets are rotated when the incident could have exposed them.

## Drill record

| Date | Environment / drill | What was exercised | Result | Follow-up |
| --- | --- | --- | --- | --- |
| 2026-12-23 | Tabletop walkthrough | Steps, targets (RPO 24h, RTO 4h) and roles reviewed. No database was restored. | Complete. | None. |
| 2026-12-30 | Local (PGlite) | Every migration applies from an empty database in order (`npm run db:check`). | Pass. | None. |
| Pending | Hosted staging/production | Supabase backup or PITR restore to a scratch project, timed against the 4-hour RTO, then re-apply migrations and Auth settings and run the sign-in, booking and health smoke checks. | **Not run yet — owner action.** Needs the Supabase dashboard and a disposable staging project; hosted Supabase access is not available to the audit workspace. | Owner or DB admin schedules it and records the date, recovery point, duration and result here. |

Repeat the hosted drill at least every 6 months and after any change to the
Supabase plan or backup settings.
