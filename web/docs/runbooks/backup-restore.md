# Backup and restore runbook

This runbook covers the Studio Desk production data in Supabase project
`uxfiadudskvwpvwztozo`. The Vercel app is stateless; its code and migrations
live in this GitHub repository. External providers (Resend, Google Calendar,
Mem0, the AI provider) keep their own data and backups.

Never put keys, database dumps or personal data in Git, tickets or chat.

## Recovery targets

Owner decision, 23 December 2026:

| Target | Value | Notes |
| --- | --- | --- |
| RPO (most data that may be lost) | 24 hours | Assumes a recent Supabase backup exists. |
| RTO (time to restore service) | 4 hours | Includes verify and smoke test on staging. |

Check **Supabase Dashboard → Database → Backups** before you rely on these
targets. The plan sets the backup schedule. Point-in-time recovery (PITR) is a
separate add-on. If daily backups or PITR are not enabled, record that gap and
ask the owner to enable them. Do not assume that a backup exists.

## What must be restored

- Postgres schema and data: `public`, `studio_private` and `studio_cron`.
- Supabase Auth users. Backups include `auth` tables; check sign-in after a
  restore.
- Project-level Auth settings are **not** fully copied by a database restore:
  the magic-link email template, passkey relying-party ID and origins, allowed
  redirect URLs and SMTP settings. Re-apply them from the README and from
  [passkey-rollout.md](passkey-rollout.md).
- Storage objects in the `studio-files` bucket. Check whether the elected plan
  backs up Storage. If not, keep the source files elsewhere.

## Restore to staging first

1. Write down the start time, the incident or request, and the backup or
   PITR time you will restore to.
2. Open **Supabase Dashboard → Database → Backups**. Pick the latest backup
   before the incident, or the PITR timestamp.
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

6. Re-apply Auth settings on the restored project: the magic-link template
   (`web/supabase/templates/magic-link.html`), passkeys (disable until the
   staging check passes), site URL and redirect URLs.
7. Point the staging Vercel project at the restored Supabase URL and keys.
   Keep the values in Vercel environment variables only.
8. Smoke test: `GET /api/health` returns 200, `/sign-in` sends a code,
   an owner signs in with MFA, `/book` shows open slots, a project opens.

## Restore to production

Use this only on the owner's instruction.

1. Tell staff that the Desk is read-only or paused. Stop the scheduled work:

   ```sql
   select cron.unschedule('desk-worker-12m');
   ```

2. Restore the chosen backup or PITR point to the production project.
3. Repeat the schema and Auth checks above.
4. If the cause was a security incident, rotate every secret before going
   live: Supabase service key, Resend keys and webhook secret, `CRON_SECRET`,
   `studio_cron.config` URL and secret, API tokens and webhook secrets.
5. Re-schedule the worker (see [operations.md](operations.md)) and confirm one
   run completes.
6. Promote the current known-good deployment if needed (see
   [release-rollback.md](release-rollback.md)).
7. Confirm `GET /api/health` returns 200 and `{"ok":true}`. Run the smoke test.
8. Record the restore time, data lost since the backup, and the follow-up
   actions.

## Verification checklist

- [ ] Backup or PITR time is recorded and is before the incident.
- [ ] Restore was made into a new or staging project first.
- [ ] Every migration after the backup is applied; hashes match the manifest.
- [ ] Auth template, passkeys, URL settings and redirect URLs are re-applied.
- [ ] Owner sign-in with MFA works; `/book` and one project page load.
- [ ] `GET /api/health` returns 200.
- [ ] The worker run completes after `desk-worker-12m` is scheduled again.
- [ ] Secrets are rotated when the incident could have exposed them.

## Drill record

| Date | Drill | Result | Notes and follow-up |
| --- | --- | --- | --- |
| 2026-12-23 | Tabletop walkthrough of this runbook | Complete | Steps, targets (RPO 24h, RTO 4h) and roles reviewed. No database was restored. |
| Pending | Staging restore from a real Supabase backup | Not run | Needs the Supabase dashboard and a disposable staging project. Owner or DB admin to schedule. Record the date and duration here when done. |
