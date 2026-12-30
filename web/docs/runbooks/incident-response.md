# Incident response runbook

What to do when the Desk is down, data is at risk, or an account may be
compromised. Use this when studio data, client data, sign-in, sending or the
booking diary may be at risk. Keep this page with the owner and the on-call
deputy, and keep notes in one place. Never paste secrets, tokens, keys or
client data into tickets, Git or chat.

## Roles and contacts

| Role | Who | Responsibility |
| --- | --- | --- |
| Incident lead | Studio owner (or named deputy) | Declares the incident, decides containment, owns updates. |
| Deputy | One named senior staff member | Takes over if the owner is unreachable for 30 minutes. |
| Technical operator | Owner or developer with Supabase and Vercel access | Runs database, deployment and key changes. |
| Communications | Owner | Speaks to clients and providers. Only the owner approves client messages. |

Record real names and phone numbers in the studio's private contact list. Do
not store personal phone numbers in this repository.

## Severity

- **S1:** Data breach or exposure, unauthorised owner access, lost or corrupt
  production data, or the Desk is fully down for more than 30 minutes.
- **S2:** A single account may be compromised, client link exposure is
  suspected, outbound email is sending wrong messages, or the worker is failing
  for more than 25 minutes.
- **S3:** A feature is degraded, a scheduled job is late, or a security alert
  needs review with no evidence of harm.

## Detect

- `/api/health` returns `503` when the worker is failing, unavailable, stuck
  over two minutes, or overdue by more than 25 minutes. Put an external uptime
  monitor on it (owner action; see `performance-and-alerting.md`).
- **Integrations** shows the latest worker runs, error category, failed
  outbox rows and queued owner alerts. After three failed runs one alert is
  queued for the owner.
- **Owner alert bar** shows `security_alert` and other owner notices.
- **`/accounts`** (owner, MFA) shows failed sign-in/MFA/passkey attempts per
  member, repeated failures, last sign-in, active sessions and anomaly flags
  (including owner changes to another member's access).
- **`/security`** shows a member's own sessions, passkeys and recent account
  changes.
- Supabase, Vercel and Resend provider emails (quota, failed sends, failed
  deployments).

## First 15 minutes

1. **Declare** the incident in the incident log (date/time in Europe/London,
   severity, lead, what is known). Tell the owner and deputy, use the studio
   owner contact on file, and agree who leads the response and who talks to
   clients.
2. **Stop the harm.** Turn the related `STUDIO_Fnn_MODE` flag to `off`, pause
   the worker or webhook endpoints, or roll back the deployment (see
   [release-rollback.md](release-rollback.md)). Choose the smallest action that
   stops the problem.
3. **Preserve evidence** before changing state: save times, deployment ids,
   request ids and error text. Copy relevant rows from `studio_security_events`,
   `studio_access_failures`, `studio_web_events`, `studio_runs`, `studio_outbox`
   and provider logs. Do not delete sessions, users, rows, logs or the bad
   deployment until the record is saved.
4. **Contain** using the playbook below. For S1/S2, notify affected people only
   after the facts are checked; do not speculate.
5. **Open the right runbook:** [backup-restore.md](backup-restore.md) for data
   loss; [auth-recovery.md](auth-recovery.md) for account access;
   [operations.md](operations.md) for the worker, cron or monitor;
   [release-rollback.md](release-rollback.md) for a bad deployment.

## Assess

- What data was involved: client contact details, project files, booking
  details, payment notes, account sessions?
- Which people are affected, and how many?
- Is the cause still active? Is there a copy of the data outside the studio?
- Check `studio_link_access_audit`, `studio_runs`, `studio_security_events`
  and the Vercel deployment logs for the window.
- Write down the timeline in UTC and London time.

## Containment playbook

### Suspected account compromise (staff or owner)

1. Owner opens **`/accounts`**, finds the member and selects **Park account**
   with a reason. Parking ends their sessions, blocks sign-in, blocks client
   access and removes client project grants.
2. If an owner account is compromised, use the other owner to park it. If no
   other owner is available, use the Supabase dashboard to delete that user's
   sessions and TOTP/passkey factors, then reset access.
3. As owner, review **Integrations → Access review** (use **End all sessions**
   or disable a member who should lose access) and `/accounts` for sessions the
   person does not recognise, passkey changes and failed attempts.
4. Remove unknown passkeys on `/security` or in Supabase Authentication →
   Users, then reset the authenticator (see [auth-recovery.md](auth-recovery.md)).
5. Rotate any secret the account could read: Supabase secret key, Resend key,
   Vercel token, Google/Mem0 credentials (see key rotation below).
6. Only after the cause is fixed, unpark the account and require fresh MFA and
   passkey enrolment.

### Lost or stolen device

1. Member (or owner) ends all sessions in **Settings → Security** or
   **Integrations → Access review**.
2. Owner removes the member's passkeys in Access review and deletes the TOTP
   factor in Supabase **Authentication → Users**.
3. Member signs in again by email code and re-enrols MFA and passkeys.

### Client capability link leaked

1. Owner opens **Projects → Client link** (or **`/accounts` → Client access**)
   and revokes the link. Revocation is soft and keeps the audit row; revoked
   links return the invalid page immediately.
2. For named client viewers, revoke the member's grant on `/accounts` or in the
   project's client viewer. Their next request fails the membership check.
3. Check `studio_link_access_audit` for recent client views, decisions and
   project updates to see what was exposed.

### Outbound email problem or Resend key leak

1. Pause outbound email: in Vercel set `RESEND_API_KEY` to an empty value or
   replace it with a new key, then redeploy. Nothing sends without a working
   key.
2. Check **Integrations** and **Today** for queued or failed approved mail.
   Approved emails are immutable: do not edit them; park or cancel the task
   and queue a correction through the owner approval flow. If a message should
   not have been sent, contact the recipient.
3. Rotate the Resend key and its webhook secret in Resend and save the new
   values in Vercel.

### Key or token exposure and secret rotation

Rotate the affected value at the provider first, then update the Vercel
**Production** variable and redeploy. Rotate in this order, redeploying after
each group: Supabase secret key and publishable key (Supabase dashboard → API
keys, then Vercel), `RESEND_API_KEY` and its webhook secret, `CRON_SECRET` (at
least 32 random characters), the Vercel access token (Vercel account tokens,
then re-save in **Integrations → Vercel settings**), booking API tokens,
outbound webhook secrets, `studio_cron.config` URL and secret, Google Calendar,
Mem0 and any other webhook secrets. Revoke old keys and API tokens at the
provider. Never paste a key into chat, a ticket or a commit.

### Bad deployment

Promote the previous good deployment in Vercel (see
[release-rollback.md](release-rollback.md) and `backup-restore.md`), then
confirm `/api/health` and owner sign-in.

### Rollout feature misbehaving

Set the relevant `STUDIO_Fnn_MODE=off` in Vercel and redeploy. A flag change
never grants access; `off` hides the feature and stops new writes. Check
`web/docs/area-reviews/19-rollout-reliability.md` for the feature list.

### Data loss or corruption

Follow [backup-restore.md](backup-restore.md). Freeze cron first.

## Notify

- Tell the owner without delay. The owner decides on client and regulator
  contact.
- A personal data breach that is likely to risk people's rights must be
  reported to the Information Commissioner's Office (ICO) within 72 hours of
  becoming aware. Record the decision either way.
- Tell affected clients when the risk is high, in plain English, without
  guessing at facts you have not confirmed.

## Recover and close

1. Confirm the fix with the verification list in
   [backup-restore.md](backup-restore.md); confirm `/api/health` returns 200
   and the affected journey works.
2. Restore service or data (see [backup-restore.md](backup-restore.md)).
3. Rotate any secret that may have been exposed before re-enabling features.
4. Re-enable flags and cron only after the check passes.
5. Within five working days, write a short post-incident review: timeline,
   cause, impact, what worked, one or two concrete changes with owners and
   dates. Store it with the incident log, not in this repository.
6. Update this runbook and any missing alert.

## Alert-path test record

| Date | Test | Result |
| --- | --- | --- |
| 2026-12-30 | Local PGlite tests cover failed-attempt recording, owner alerts, anomaly rule E (owner access change on another member) and account parking. | Pass (`npm test`, `tests/accounts-db.test.ts`, `tests/security-events.test.ts`). |
| — | Hosted: synthetic security alert reaches the owner alert bar and the uptime monitor emails the owner within 15 minutes. | **Not run yet — owner action.** Needs hosted credentials and monitor access. Record the date and result here. |

## Known security trade-offs (reviewed 30 December 2026)

- **Auth throttle fails open when the throttle RPC errors.**
  `takeAuthAttempt` (`web/lib/auth-throttle.ts`) returns `unavailable` when
  `studio_auth_throttle_take` errors or throws. The email-code and passkey
  sign-in paths treat that as allowed to continue so a database or RPC fault
  cannot lock the owner out. Turnstile is still checked first when configured,
  Supabase Auth has its own rate limits, and every real verification failure is
  recorded in `studio_access_failures` (including failed passkey
  verifications). Client sign-in rejects anything other than `allowed`. If the
  owner wants hard lockout during a throttle outage, change the guard to reject
  `unavailable` and accept the lockout risk; monitor `/api/health` and function
  logs for throttle RPC errors.
- **Failure bucket hashes are a single unsalted SHA-256 prefix.**
  `email_hash` / `ip_hash` in `studio_access_failures` are the first 40 hex
  characters of SHA-256 over the trimmed lower-case address (or IP). They are
  used only for counting and deduplicating attempts, never as an authenticator.
  An attacker who can read the table and already knows a candidate email can
  confirm a match by hashing it. The table is readable only through
  owner/staff security-definer functions, not directly by clients or staff. A
  salt or keyed HMAC would stop that confirmation but would change every hash;
  if the owner wants it, add a versioned prefix and rotate with a migration so
  old counts stay readable.
