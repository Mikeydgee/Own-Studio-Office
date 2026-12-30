# Auth recovery runbook

Steps for an owner or operator when a member loses access or when security
needs to be reset. Never paste secrets, tokens or codes into tickets or chat.

## A member lost their authenticator and passkeys

1. Sign in as an owner with two-step verification.
2. Open **Integrations → Access review**. Find the member.
3. Remove each passkey for that member with **Remove passkey**.
4. Open the Supabase dashboard → **Authentication → Users**, find the member,
   and delete their TOTP factor.
5. Tell the member to sign in with an email code at `/sign-in`. They can then
   enroll a new authenticator on `/mfa` and add a new passkey on `/security`.
6. If the member may also have a stolen session, select **End all sessions** in
   Access review before telling them to sign in.

Operator alternative without the Desk: use the Auth admin API
`supabase.auth.admin.passkey.deletePasskey({ userId, passkeyId })` and
`supabase.auth.admin.deleteFactor(...)`, then ask the member to sign in by
email code.

## An unknown session or passkey appears

1. Ask the member to open **Settings → Security** (`/security`) and choose
   **Sign out this session** on every session they do not recognise. The
   current window stays signed in.
2. Check **Recent account changes** on the same page for the time a passkey
   was added, renamed or removed.
3. If a passkey was added by someone else, remove it on `/security`, then
   remove the authenticator factor in Supabase and reset the account as above.
4. As owner, open **Integrations → Access review** to see every member's
   session count and end all sessions if needed.
5. Review the in-app owner alert bar for a `security_alert` entry. Several
   failed session or passkey checks raise one. Clear it after review.

## When to revoke all sessions

- A device is lost or shared, or a password manager sync is suspected.
- A passkey or authenticator was removed unexpectedly.
- A member leaves the studio: use **Disable member** in Access review. This sets
  `studio_members.enabled = false` and ends every session at once. An owner
  cannot disable themselves or the last enabled owner.

## Verify the desk session functions are live

Run this SQL in the Supabase SQL editor, or rely on the app:

```sql
select studio_auth_session_active() as active;
select * from studio_auth_session_list();
```

- `studio_auth_session_active()` must return `true` for a live signed-in
  session and `false` for a session ID that another window signed out.
- If `/security` shows “Sessions are unavailable”, migration
  `20261215220000_auth_sessions.sql` (and later security migrations) has not
  been applied to this project.
- Run `npm run auth:contract` against staging after a Supabase upgrade or a
  project pause/restore. See [passkey-rollout.md](passkey-rollout.md).

## After a Supabase project pause or restore

1. Confirm **Authentication → Passkeys** is still enabled and the relying party
   ID and origins match the Desk host.
2. Sign in as an owner and open `/security`. Confirm the session list loads.
3. Run the manual **Auth contract check** workflow on staging.
4. If passkeys fail, use email code sign-in and keep passkeys off until the
   contract check passes.

## Retention

`studio_auth_session_meta` stores the user agent, IP address, city, region,
country and first/last seen time for a session. Rows cascade when the Auth
session is deleted. The daily cron prunes rows older than 90 days whose
session no longer exists. `studio_security_events` keeps non-sensitive action
records and never stores tokens, cookies, email codes or raw user agents.
Security notice emails are deduplicated to one per event per five minutes.
