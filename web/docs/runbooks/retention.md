# Data retention runbook

How long the Desk keeps each kind of data and how it is removed. Dates and
times use Europe/London. The owner is the data controller for the studio.

## Schedule

| Data | Table / store | Retention | How it is enforced | Evidence |
| --- | --- | --- | --- | --- |
| Failed sign-in, MFA, passkey and member-check attempts | `studio_access_failures` | **180 days** | Each new failure deletes rows older than 180 days. Stores only SHA-256 hashes of email/IP plus kind and optional user id — never the raw email or IP. | Migration `20261230160000_account_management.sql`; test `tests/accounts-db.test.ts`. |
| First-party web measurement events | `studio_web_events` | **180 days** | Each recorded event (or prune call) deletes rows older than 180 days. Stores only allowlisted event and route class, bucketed duration, device class, no IP, no query string, no tokens, no email. | Migration `20261230176000_web_measurement.sql`; test `tests/web-measurement-db.test.ts`. |
| Session location metadata (city/country) | `studio_auth_session_meta` | **90 days** | Service-role function `studio_prune_auth_session_meta(p_days default 90)`; rows go once their Auth session is gone. | Migration `20261216130000_session_meta_retention.sql`. Run it from pg_cron or the SQL editor monthly (see below). |
| Worker run history and worker run log | `studio_runs`, run log | **30 days** | Pruned by the existing pg_cron schedule documented in `README.md` (Scheduler). | `README.md` Scheduler; migrations `20261219070000_rollout_retention_growth.sql` and earlier. |
| Account change security events | `studio_security_events` | **Owner decision needed; suggested 365 days** | No automatic prune exists today. Events are small, contain no secrets and are shown on `/security` and `/accounts`. | Gap recorded 30 Dec 2026; owner to approve a window or add a prune migration. |
| Booking requests, tasks, enquiries, quotes, projects, finance records, client links, outbox | Business records | Retained while the studio needs them; deleted on owner request or when an account is deleted | Client memberships and access are removed when an account is deleted on `/accounts`. | `/accounts` delete action; `studio_owner_remove_member`. |
| Auth users, passkeys and TOTP factors | Supabase Auth | Removed when an account is deleted; retained if audit foreign keys block `deleteUser` (the page reports `deleted-kept`) | `/accounts` delete removes membership, sessions and client grants, then calls the Auth admin delete. | `web/app/accounts/actions.ts`; `tests/accounts.test.ts`. |
| Owner alert records and notices | `studio_notifications` / owner alert bar | Until the owner clears them | Owner clears notices after review. | Owner notice bar. |

## Scheduled cleanup to confirm in Supabase

In the Supabase SQL editor (service role), confirm a pg_cron job exists for
the Desk worker and add the monthly session-metadata prune if it is absent:

```sql
select public.studio_prune_auth_session_meta(90);
```

The 180-day prunes for `studio_access_failures` and `studio_web_events` run
inside their record functions, so they keep working without a separate job.

## Owner data requests

- **Member leaves:** Owner opens `/accounts`, selects **Delete access
  completely** and types the member's email to confirm. Membership, sessions,
  client grants and client memberships are removed. If the page reports
  `deleted-kept`, delete the Auth user in Supabase **Authentication → Users**
  after checking the audit records that reference it.
- **Client asks what is held:** Booking, enquiry, project and finance records
  are the studio's business records. The owner can export the relevant rows
  from Supabase and correct or delete them on request. Payment and tax records
  may need to be kept for statutory periods; take accountant advice before
  deleting them.
- **Backups:** Supabase backups age out on the provider's schedule. A deleted
  row can reappear only if a backup is restored; re-apply the deletion after a
  restore.

## Review

Review this schedule yearly and after adding any table that stores personal
data. Record the review date and owner decision below.

| Date | Reviewer | Change |
| --- | --- | --- |
| 2026-12-30 | Full-site audit (security lane) | Initial schedule written; automatic prune confirmed for failures, web events, session metadata and worker runs; security-events window left for owner decision. |
