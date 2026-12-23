# Data retention and deletion schedule

Owner decisions and existing automatic rules for Studio Desk data in the
Supabase project. Review this page at least once a year with the owner.

| Data set | Where | Keeps for | How it is removed | Basis |
| --- | --- | --- | --- | --- |
| Link-access audit (`studio_link_access_audit`) | Postgres | 24 months | `select public.studio_prune_link_access_audit()` | Owner decision, 23 December 2026 (SEC-09). Run monthly or add a pg_cron job. |
| Auth session metadata (`studio_auth_session_meta`) | Postgres | 90 days after the Auth session ends | Worker calls `studio_prune_auth_session_meta(90)` on each run | Existing security rule; migration `20261216130000_session_meta_retention.sql` |
| Security events (`studio_security_events`) | Postgres | No automatic expiry | Owner review; rows cascade when the Auth user is deleted | Small non-sensitive action log |
| Worker runs (`studio_runs`) | Postgres | 30 days | `studio_prune_runs()` daily 03:17 via pg_cron | Migration `20261213110000_run_retention.sql` |
| pg_cron job history (`cron.job_run_details`) | Postgres | 30 days | Daily 03:23 via pg_cron | Migration `20261213130000_desk_scheduler.sql` |
| Intake files (`studio_files` and storage objects) | Postgres and Storage | Expiry date on the row (default 1 day; up to 90 days when linked to a task) | Worker `removeExpiredFiles` removes expired files and storage objects | Migration `20261209090423_intake_attachments.sql` |
| Mail delivery receipts (`studio_mail_delivery_receipts`) | Postgres | 30 days | Cleanup in the send path | Migration `20261218070100_durable_mail_receipts.sql` |
| Model usage reservations (`studio_usage`) | Postgres | Open reservations cleaned after 1 day | `studio_reserve_usage` removes stale unfinished rows | Migration `20261223000400_usage_reservation_cleanup.sql` |
| Approved email content and threads | Postgres (`studio_outbox`, mail tables) | Default review after 90 days | Owner deletes a finished task or reviews completed threads; deletion keeps the history event without the body | README: Verify before connecting studio data |
| API tokens (`studio_api_tokens`, inbound event tokens) | Postgres | Expiry date on the token; audit rows keep after revoke | Token expiry or owner revoke; activity rows remain for the audit trail | Booking API design |
| Client and project records | Postgres | Life of the project plus the studio's legal and insurance needs | Owner deletes or exports records; no automatic deletion | Owner policy |

## Notes

- Never keep raw capability tokens or secrets in audit tables.
- `studio_link_access_audit` pruning is not yet in the 12-minute worker. Run
  the prune function monthly or schedule it with pg_cron; a scheduled job is a
  database admin action.
- Before deleting records that may be needed for tax, insurance or a live
  dispute, ask the owner. Record any deletion hold.
- Deletion requests from a client should be handled by the owner after
  checking legal retention duties.
