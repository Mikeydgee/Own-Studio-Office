# Passkey rollout runbook

This runbook turns passkeys on for a Supabase project, runs the auth contract
check on staging, and rolls back safely. Passkeys in hosted Supabase are still
experimental, so a staging pass comes before production.

## Before you start

- You need the Supabase project owner role for the Desk project.
- Use a staging project with a dedicated test member. The test member must sign
  in with a password and have TOTP enabled. Do not use a real staff account.
- Apply the Desk migrations first, ending with
  `20261215220000_auth_sessions.sql`. The check needs `studio_auth_session_list`.

## Supabase dashboard settings

Open **Authentication → Passkeys** and set:

| Field | Production value | Staging value |
| --- | --- | --- |
| Enable passkey authentication | On | On |
| Relying Party Display Name | `Own. Studio Desk` | `Own. Studio Desk` |
| Relying Party ID | `own-studio-desk.vercel.app` (or the stable custom domain) | the staging host, for example `stage-desk.example.com` |
| Allowed origins | `https://own-studio-desk.vercel.app` | `https://stage-desk.example.com` |

Keep the relying party ID stable. Changing it makes every saved passkey
unusable. Changing the origin list only changes where the ceremony may run.
HTTPS is required except on loopback addresses.

The same fields through the Supabase Management API are:

```http
PATCH https://api.supabase.com/v1/projects/{ref}/config/auth
Authorization: Bearer $SUPABASE_ACCESS_TOKEN
Content-Type: application/json

{
  "passkey_enabled": true,
  "webauthn_rp_display_name": "Own. Studio Desk",
  "webauthn_rp_id": "own-studio-desk.vercel.app",
  "webauthn_rp_origins": ["https://own-studio-desk.vercel.app"]
}
```

Use separate values for the staging project. Never put the access token in a
file or a commit.

## Staging check

1. Use the protected `studio-desk-staging` GitHub environment or your
   local shell. Independently verify both Supabase project references and use
   only a disposable test member with verified TOTP:

   ```sh
   CONTRACT_SUPABASE_URL=https://<staging-ref>.supabase.co
   CONTRACT_STAGING_PROJECT_REF=<staging-ref>
   CONTRACT_LIVE_PROJECT_REF=<live-ref>
   CONTRACT_SUPABASE_PUBLISHABLE_KEY=<staging publishable key>
   CONTRACT_EMAIL=<disposable staging member email>
   CONTRACT_PASSWORD=<disposable staging member password>
   CONTRACT_AAL2_ACCESS_TOKEN=<short-lived AAL2 token for that same member>
   ```

2. Run `npm run auth:contract` from `web/` or use the manual workflow
   **Auth contract check (manual)**. The contract requires the supplied
   AAL2 session and creates one AAL1 fixture session for the same member.

3. The list must contain both exact sessions and every expected field.
   The script revokes only the session it created and checks that the
   revoked session is no longer active. It never revokes the supplied
   AAL2 session or signs the member out of all devices. A fixture error or
   an interrupted run fails. Disabled passkeys are reported as a separate
   skip and do not prove the passkey feature is working.

4. The command refuses live and unverified origins. There is no production
   override. Keep short-lived fixture tokens out of logs and source.

## Production rollout

1. Enable passkeys with the production values above.
2. Deploy the Desk code that contains `/security`.
3. Sign in as the owner in two browsers, open `/security`, and confirm both
   sessions appear with the current window first.
4. Sign out the second session and confirm it lands on
   `/sign-in?status=ended` at the next request.
5. On a test account, add a passkey, sign out, sign in with the passkey, then
   complete the authenticator step. Remove the test passkey and delete the
   test account.

## Rollback

- Turn **Enable Passkey authentication** off (or set `passkey_enabled: false`).
  Saved passkeys stay stored but cannot be used until passkeys are enabled
  again. Email code sign-in and TOTP keep working.
- Existing signed-in sessions are not ended by turning passkeys off.
- If a passkey cannot be removed from the account that owns it, remove it in
  Supabase Authentication → Users or with
  `supabase.auth.admin.passkey.deletePasskey({ userId, passkeyId })`. Owners can
  also remove a member's passkey from **Integrations → Access review**.
- Keep the relying party ID unchanged through rollback, then re-enable.
- If the provider changes `auth.sessions` columns or function behaviour, the
  contract check fails. Stop the rollout, keep the previous app deployment,
  and use email code sign-in until the functions are updated.
