# Area review 18: Account management

Route: `/accounts` (Studio → Accounts). Owners have full management. Staff see the staff-safe directory and permission summaries only. Date: 30 December 2026.

## 1. Audit findings

- **No single account page existed.** Member listing, endings and enable/disable lived on `/integrations/access` without emails, last sign-in, failed attempts, anomalies, client access or client-link previews. Adding a member needed the Supabase dashboard and SQL editor.
- **No in-app member onboarding.** Accounts could only be created by hand. There was no queue-only access email or urgent alert; the only member email was Supabase Auth's own sign-in code.
- **Failed access attempts were not recorded.** `sign_in_failed` existed as a label and event kind but nothing wrote it. Only a coarse failure counter raised one `security_alert` after five provider errors, with no per-account view.
- **No anomaly view.** Refused revoked sessions, sign-outs, passkey changes by another account and new session countries were recorded but never surfaced together.
- **Client access and links were split.** Named client grants lived on each project's client-viewer page; legacy links had a one-time URL and a preview inside the project's client panel. There was no overview across projects, no named-view preview from one place, and no delete-access action that cleared client grants with membership.
- **Parking was implicit.** Disabling a member had no reason or timestamp and no owner-only summary; there was no confirmation naming what access would be removed.
- **No event kinds for account lifecycle.** `studio_security_events` only accepted session and passkey events, so adding, parking, deleting and queuing account email could not be audited in the same trail.

## 2. What changed and new ideas

### Pure helpers (`web/lib/accounts.ts`, `web/lib/access-failures.ts`)

- `accountPermissions(role)` and `permissionSummary(role)` give plain-English capability lists that match the real server rules (owner includes Finance, email approval, Integrations, account management; staff has workspace access, own expenses and no ledger/sending/owner settings).
- `emailHash` and `ipHash` produce 40-character SHA-256 buckets; the raw email, IP, code or cookie is never stored. `recordAccessFailure()` calls the service-only RPC and never throws or blocks the response.
- `clientAccessState()` classifies a grant as active, expired, revoked or inactive. `formatLondonDate/Time` use Europe/London for every displayed time.
- `accessEmailCopy()` and `urgentAlertCopy()` build the exact default subject and body for invite, resend, client-access and urgent-alert emails.
- `summariseAccessFailures()` groups failures by hashed email inside the selected window and maps known hashes back to known member/client emails.
- `detectAccountAnomalies()` applies seven deterministic rules: 5+ failed attempts for one email inside 10 minutes (reusing the existing security-alert threshold and window), any failed attempt on a parked/disabled member, 3+ attempts for an unknown email, a refused revoked session, a security setting changed by a different account, a latest session country not seen earlier, and 3+ session sign-outs in 24 hours.
- `parseAccountPanel()` and `accountsHref()` keep dialog and filter state in the URL.

### Database (`web/supabase/migrations/20261230160000_account_management.sql`)

- `studio_members` gains `parked_at` and `park_reason` (up to 300 characters).
- `studio_security_events` accepts the new events `account_added`, `account_parked`, `account_unparked`, `account_deleted`, `access_email_queued`, `urgent_alert_queued`, `client_access_granted` and `client_access_revoked`; the existing check is replaced with the same constraint name.
- `studio_access_failures` stores only `email_hash`, `kind`, optional `user_id` and `ip_hash`, and `created_at`. RLS is enabled; only `service_role` has table access. `studio_access_failure_record()` is service-role-only, validates the hash and kind, tolerates a missing user row and prunes records older than 180 days.
- `studio_account_directory()` is readable by any enabled member with `aal2` and returns only user id, Auth email, role and enabled state — the staff-safe view.
- Owner-only (`auth.uid()` + `aal2` + enabled owner) security-definer functions: `studio_owner_account_list()` (email, role, enabled, parked state/reason, last sign-in from `auth.users`, session count and last active, client grant count, project count), `studio_owner_security_events(p_limit)` (activity across all accounts), `studio_owner_access_failures(p_days)` (raw hashed attempts in the window), `studio_owner_client_access()`, `studio_owner_client_projects()`, `studio_owner_park_member(p_user, p_reason)` (ends every session; refuses self and the last enabled owner), `studio_owner_unpark_member(p_user)`, `studio_owner_remove_member(p_user)` (deletes client memberships, sessions and the member row; refuses self and the last enabled owner) and `studio_owner_queue_account_email(p_user, p_kind, p_subject, p_body, p_request)`.
- Queueing an account email inserts one review task (`agent = 'pam'`, `status = 'review'`, unique `source_event = 'account-mail:<request>'`) and one `studio_outbox` row with `approved_by = auth.uid()`. A repeated request returns `null`; nothing sends directly. The existing worker and approval checks send the exact stored message.
- The existing `studio_owner_member_list`, `studio_owner_member_sessions`, `studio_owner_revoke_member_sessions` and `studio_owner_set_member_enabled` functions are unchanged.
- PGlite-compatible: Auth reads use `to_jsonb(u)->>'email'`, `last_sign_in_at` and `email_confirmed_at` so stubs without extra columns still apply cleanly.

### Failed-attempt recording

- `web/app/auth-actions.ts`: a wrong-format or rejected email code records `email_code`; a throttled code request or verification records `request_throttle` / `verify_throttle`; a wrong or rejected authenticator code records `mfa_code` with the signed-in user id.
- `web/lib/access.ts`: an authenticated user with no studio member row records `not_member`; a disabled/parked member records `disabled`, then takes the existing denied redirect.
- `web/app/client/sign-in/actions.ts`: throttled client requests record `request_throttle` / `verify_throttle`; a refused client code records `client_code`.
- Passkey verification happens in Supabase Auth without an email in the server action, so it is not attributed to an account bucket; provider errors still feed the existing security failure alert.

### Page and actions (`web/app/accounts/`)

- `page.tsx` loads the staff directory for staff and, for the owner, the owner RPCs, per-member sessions and passkey counts (via the existing Auth admin API), legacy client links with `clientLinkPreview` built from visible updates and open client-visible decisions, and named client-viewer summaries. Each source is tracked separately so a failed read is reported as unavailable, never as empty or an all-clear.
- `view.tsx` renders a summary strip, search, quick section jumps, member cards with status/role/permission badges, last sign-in, sessions, passkeys, project access ("All N studio projects"), failed attempts and anomaly badge, plus owner controls. Staff see only the directory, role, active/parked state and permission summary.
- Accessible native `<dialog>` panels are URL-backed (`?panel=add|permissions|email|alert|park|delete|grant|revoke|preview|link-preview|client-email&account=…&project=…`), close with Escape/backdrop/Close, restore focus, and support refresh, Back and sharing. Each email dialog shows the exact recipient, editable subject and body with a live preview. The delete dialog requires typing the account email and lists what is removed.
- Client access is grouped by project with state, expiry and actions (preview named view, queue access email, revoke). Client links show state, expiry and next step, with a preview dialog showing the exact client-designated fields and a revoke confirmation.
- Owner-only actions live in `actions.ts`; every one starts with `requireMember()` and an owner check, validates ids, roles, lengths, dates and confirmations, records a security event, and revalidates `/accounts`, `/integrations/access`, `/security`, `/team` and `/`. Deleting access removes passkeys via the Auth admin API and tries to delete the Auth identity; when audit records keep the identity, the success notice says the identity was kept without access.
- Styles are local in `accounts.module.css`; no shared stylesheet was edited.

### Navigation and shared edits

- `web/app/daybook/app-nav.ts`: new Studio tab **Accounts** at `/accounts`, visible to owners and staff.
- `web/lib/rollout/f05-navigation.ts`: new staff-capability child `accounts` (route id `accounts`) and `/accounts` added to the allowed return prefixes so Back targets validate.
- `web/app/shell.tsx`: `accounts` active key and route mapping. `web/app/daybook/AppChrome.tsx`: Accounts icon.
- `/security` and `/integrations/access` link to Account management.
- `web/lib/security-events.ts`: new event kinds, labels and safe detail keys (`role`, `kind`).
- `web/tests/daybook-nav.test.ts`: expected Studio tab lists and allowed route sets include Accounts.
- `web/README.md`: new **Account management** section with the migration name.

### Tests

- `web/tests/accounts.test.ts` — 8 tests: permission summaries, hashes, client access states, exact email copy, panel/href parsing and London dates, failure grouping, every anomaly rule plus clean cases, and new security-event labels/sanitising.
- `web/tests/accounts-db.test.ts` — 6 PGlite tests over every migration from scratch: directory is staff-safe and all owner RPCs refuse staff/anon/aal1; park/restore ends sessions and refuses self and short reasons; remove deletes client grants, sessions and membership and refuses self/missing; account emails queue one review task and one approved outbox row with dedupe, validation and staff refusal; failed attempts are service-only, validated and owner-summarised; owner security events, client access/project summaries and the new event kinds stay owner-scoped.

## 3. Checks run

- `npm run typecheck` — pass.
- `node --experimental-strip-types --test tests/accounts.test.ts tests/accounts-db.test.ts tests/daybook-nav.test.ts tests/security-events.test.ts tests/owner-access.test.ts` — see final report for counts.
- `npm run db:check` — pass (all migrations apply to a clean PGlite database, including `20261230160000_account_management.sql`).
- `npm run build` — not run in the worktree (lead runs the combined build after merging the parallel area branches).

## 4. What could not be checked

- No browser or signed-in visual pass: the worktree has no `.env.local` and `/accounts` requires a configured Supabase session and MFA. Dialog focus entry/restore, Escape and backdrop close, 390 px layout, clipboard-free flows and toast/notice announcements were verified by code, typecheck, unit tests and PGlite only.
- No live Supabase Auth admin round trip: creating an Auth user, listing passkeys, deleting passkeys, deleting an Auth identity, and the real Resend worker sending a queued account email were not exercised. The queue rows and approval fields are covered by PGlite tests; the actions are typechecked.
- The new migration adds new RPCs and table columns; on an existing hosted project it must be applied before the page is used. The page shows the migration pointer when the RPCs are missing.

## 5. Suggested `web/README.md` wording

Applied as the new **Account management** section directly after **Sign-in security: sessions and passkeys**.

## 6. Full-site audit follow-up fixes (30 December 2026)

After the full-site lane audits (`docs/portal-audit/2026-12-30-full-site/`), this area was tightened:

- **Email queue idempotency**: each email dialog now renders one hidden UUID `request` shared by retries; the action validates it with `accountRequestId`, and every submit button disables while pending. A double submit queues one task and one outbox row.
- **Bounded page load**: `/accounts` loads one wave of bounded owner reads. Member sessions/passkeys load only for the open `?panel=account-security&account=…` dialog; link and viewer previews load only for the open preview dialog. Truncation notices appear for links (40), events (100), failures (4000), session locations (500) and link previews (200 updates / 300 decisions).
- **Account lifecycle**: parking clears client project grants; a studio member (enabled or parked) is excluded from client sign-in eligibility and client viewer lists/grants; adding a member clears previous client grants. A failed membership insert after creating an Auth identity cleans up the orphan identity and records `orphan_identity_kept` if cleanup fails.
- **Security**: account email bodies reject control characters except newline at the database; owner-initiated account events are recorded against the target member with the owner as actor through the owner-only `studio_owner_record_security_event` RPC, so member histories and anomaly rule E work from real writes.
- **Client flows**: `/client/[token]`, `/client/projects/[id]` and `/sourcing/share/[token]` show a temporary-unavailable view with retry instead of 404 on read errors (invalid/expired links still 404). Client self-service cancellation on `/booking/[token]` now asks for confirmation in a native dialog with focus return. Legacy `/preview?view=…` links resolve through aliases in `app/daybook/routes.ts`.
- **Payment clarity**: the client-facing payment line is derived from non-void Finance ledger invoices (`studio_client_portal`, `studio_project_client_payment`); the manual project payment field is relabelled as an internal note and no longer drives the client page or preview.
- **Dialog focus**: `/accounts` dialogs focus their heading on open and return focus to the trigger on close.
- **New migration**: `20261230174000_accounts_fixes.sql`.
- **Tests**: `tests/accounts.test.ts` (10 tests), `tests/accounts-db.test.ts` (10 PGlite tests, including park dual-role grants, control characters, target-scoped events and ledger payment), `tests/daybook-nav.test.ts` (7 tests incl. legacy aliases).
