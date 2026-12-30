# Runbooks

Operator guides for the Own. Studio Desk. Never paste secrets, keys, codes or
client personal data into tickets or chat.

- [Auth recovery](auth-recovery.md) — lost authenticator or passkeys, unknown sessions.
- [Passkey rollout](passkey-rollout.md) — Supabase fields, rollback and staging contract check.
- [Backup and restore](backup-restore.md) — RPO/RTO, Supabase restore, Vercel rollback, drill record.
- [Incident response](incident-response.md) — roles, severity, containment playbook, key rotation, alert test record.
- [Data retention](retention.md) — per-table retention windows and owner data requests.
- [Performance, measurement and alerting](performance-and-alerting.md) — budgets and uptime/alert setup.

Items marked **owner action** need hosted Supabase, Vercel or Resend access
that the development workspace does not have. The local code and migration
checks are recorded in each runbook and in
`docs/portal-audit/2026-12-30-full-site/REPORT.md`.
