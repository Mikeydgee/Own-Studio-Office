# Lane report — Security and privacy (`portal-security-privacy`)

**Audit:** `2026-12-30-full-site` · **Date:** 30 December 2026
**Target:** `preview/studio-desk-redesign` at `8973112d` (areas 12–17 and account management merged)
**Mode:** Defensive static review of source, migrations and tests in the main workspace. No exploits,
active probes, credential tests, production access, secret retrieval or customer records. No app
file was changed; this is the lane's only write. Contract and rubric: `../contract.md`.

## 1. Scope and methods actually run

- Read the contract and the security rubric; reviewed database migrations and RPCs, server actions,
  RLS/policies, public and token-scoped routes, auth flows, account management, new area work and
  the prior 17 Dec findings.
- Files read (line references in findings): `web/supabase/migrations/20261230160000_account_management.sql`,
  `20261230120000_knowledge_review_guard.sql`, `20261230140000_site_connection_status.sql`,
  `20261216100000_security_events.sql`, `20261216120000_owner_access.sql`, `20261216110000_auth_throttle.sql`,
  `20261208221841_project_supervision.sql`, `20261219100000_rollout_session_gate.sql`,
  `web/lib/access.ts`, `auth-session-gate.ts`, `access-failures.ts`, `accounts.ts`, `auth-throttle.ts`,
  `security-events.ts`, `client-portal.ts`; `web/app/auth-actions.ts`, `passkey-actions.ts`,
  `accounts/page.tsx`, `view.tsx`, `actions.ts`, `book/actions.ts`, `client/sign-in/actions.ts`,
  `client/[token]/photo/[id]/route.ts`, `own.site/actions.ts`, `templates/actions.ts`,
  `knowledge/page.tsx`, `integrations/secret-reveal.tsx`, `api/v1/bookings/route.ts`, `lib/booking-api.ts`.
- Ran read-only greps for role checks, `project_staff`, `studio_auth_session_active`, secrets/logs,
  package changes (none added), runbooks and throttle usage. Observed the lead's full test log:
  929 tests, 928 pass, 1 fail (`security.test.ts:467` "enough future booking slots",
  date-dependent; reported to lead, not a security finding).
- No hosted Vercel/Supabase environment was available; those items are marked **blocked**, not passed.

## 2. Trust-boundary and data map (short)

| Boundary | Data | Guard observed |
| --- | --- | --- |
| Anonymous → `/sign-in`, `/client/sign-in` | email, code, IP | hashed throttle buckets (`studio_auth_throttle_take`), optional Turnstile, hashed failure buckets |
| Anonymous → `/book` | name, email, phone, notes, slot | honeypot + consent only; no throttle |
| Token capability → `/booking/[token]`, `/client/[token]`, `/sourcing/share/[token]` | booking/project client-safe fields, photo bytes | SHA-256 token hash, expiry, RLS-off security-definer RPCs, field allowlists |
| Named client → `/client/projects/[id]` | client-viewer summary/milestones | verified email + active membership + expiry + published view (`client_project_member`) |
| Staff (aal2, enabled) → workspace, `/accounts` | own sessions, directory, own expenses | `requireMember` + RLS + RPC checks; `/accounts` loads owner data only when `owner` |
| Owner (aal2, enabled) → `/accounts`, Finance, Integrations | member emails, last sign-in, sessions, failures, client access | `requireOwner()` then RPCs checking uid + aal2 + enabled owner; service role only after check |
| Service/worker | outbox, bookings, notifications, site patches | service client; outbox send requires enabled owner approver (`approved-mail.ts`) |

## 3. Score table (each criterion 0–10; 10 only with evidence)

| # | Criterion | Score | Evidence |
| --- | --- | --- | --- |
| 1 | Authentication and live-session gate | 7 | App gate fails closed on missing session claim/RPC error (`auth-session-gate.ts:26-51`), `requireMember` checks member + session; but shared RLS gate `project_staff` has no live-session check and new account RPCs omit it (SP-01) |
| 2 | MFA/passkey and step-up | 7 | `requireMember` requires aal2; every owner RPC checks aal2; passkeys/registration throttled; MFA verify has no app throttle (SP-02) |
| 3 | Throttles and abuse limits | 5 | Sign-in/passkey hashed throttles exist; MFA open (SP-02), public booking open (SP-03), failure recording before throttle allows anonymous writes (SP-05) |
| 4 | RLS and tenant/record scoping | 8 | Explicit RLS on all studio tables incl. new `studio_access_failures`; owner/staff/client scoping verified in source and `tests/accounts-db.test.ts`; staff page passes no owner data (`accounts/page.tsx:66-78`); SP-01 limits direct-token scoping |
| 5 | Service-role use owner-checked, least privilege | 8 | `accounts/actions.ts` checks owner before any admin call; own.site/templates actions owner-checked; failure RPC service-only; `knowledge/page.tsx:64-79` calls `auth.admin.listUsers` on every member page load (SP-08, low) |
| 6 | Secrets, write-only forms, logs without secrets/PII | 8 | Write-only integration settings with one-time reveal (`secret-reveal.tsx`); logs carry actor uid/keys, no values; failure table stores hashes only; preview credential isolation only documented, unverifiable (SEC-01 blocked); unsalted 40-hex email hash (note) |
| 7 | Input/output handling, XSS and SSRF | 6 | Parameter validation and React escaping consistent; owner email body allows control chars at DB (SP-06, low); image proxy has DNS-rebinding TOCTOU and incomplete blocked ranges (SP-04) |
| 8 | Capability-link and client-data privacy | 10 | Token hashes only, expiry/revocation enforced; `clientLinkPreview` uses only client-designated fields (`client-portal.ts:257-301`); named viewer checks verified email, membership, expiry and published view; share board omits dates/decision/void; previews owner-only |
| 9 | Audit events, failed-attempt recording, anomalies | 7 | New hashed failure table, owner aggregation and 9-criterion anomaly detector with tests; anomaly rule E cannot fire from real events (SP-07); passkey verify failures not recorded (documented gap); SP-05 integrity issue |
| 10 | Backup/restore, retention, incident runbooks usable | 4 | Only `docs/runbooks/auth-recovery.md` and `passkey-rollout.md`; no backup/PITR restore drill, incident owner/escalation or per-table retention runbook; 180-day failure prune is opportunistic in code (SP-09) |

**Lane score = minimum criterion = 4/10.** No P0 or P1 urgent exposure found. Top gaps: SP-01, SP-02,
SP-03, SP-04, and missing recovery/incident runbooks (SP-09).

## 4. Findings

`ID | severity | evidence status | asset + role + file:line | existing guard | observed vs expected | residual risk | remediation | defensive verification check`

| ID | Sev | Evidence | Asset, role, file:line | Existing guard | Observed vs expected | Residual risk | Remediation | Verification check |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| SP-01 | P2 | verified | Direct Data API/RPC by revoked-session holder; `web/supabase/migrations/20261208221841_project_supervision.sql:58-64`; new RPCs `20261230160000_account_management.sql` (no `studio_auth_session_active`); rollouts fixed at `20261219100000_rollout_session_gate.sql:5-15` | App `requireMember` checks live session; rollout helpers add `studio_auth_session_active()`; revoked session row deleted | Shared `studio_private.project_staff` checks only JWT aal2 + enabled member, and no new account RPC checks the live session. A revoked session's unexpired access token can still pass RLS/RPCs directly until token expiry. | Revoked sessions retain direct-access window; owner RPCs reachable with stolen unexpired token | Add `and coalesce(public.studio_auth_session_active(), false)` to `project_staff` (or sensitive policies/RPCs) and to new account functions; keep short token lifetime; test cost | PGlite test: delete `auth.sessions` row, keep JWT claims → representative policy/RPC and owner account RPC refuse; normal aal2 session still passes |
| SP-02 | P2 | verified | MFA verify, aal1 member; `web/app/auth-actions.ts:58-71`, `web/lib/auth-throttle.ts:4-9` | 6-digit format check, failure recorded (`studio_access_failures`), provider limits, anomaly at 5 failures | Repeated `verifyFactor` calls reach `challengeAndVerify` without an app throttle. Expected hashed user+IP bucket before provider call. | TOTP brute-force relies on provider limits and after-the-fact detection | Add `mfaVerify`/`mfaEnroll` to `AUTH_LIMITS`; call `takeAuthAttempt` on hashed `uid:ip` before provider; generic error; test limited before provider call | Test: repeated attempts hit throttle before provider; valid code under limit succeeds; bucket contains no raw uid/IP |
| SP-03 | P2 | verified | Public booking form, anonymous; `web/app/book/actions.ts:16-19,30-70`; compare `web/lib/booking-api.ts:120-131` | Honeypot `website`, consent checkbox, slot validation, one-slot uniqueness; API has token+IP limits | `createBooking` has no throttle or Turnstile; each accepted POST creates a booking, review task and possibly a Google Calendar event. Expected hashed IP/email limit before writes. | Anonymous spam can fill bookings/tasks/calendar and send owner work | Reuse `studio_auth_throttle_take` with hashed IP + email buckets before insert; optional Turnstile; cap created events; test bounded posts and no calendar call past cap | Test: N+1 rapid submissions from one bucket are refused with generic message and create no rows/calendar call; normal booking succeeds |
| SP-04 | P2 | verified | Public photo proxy `/client/[token]/photo/[id]`; `web/app/client/[token]/photo/[id]/route.ts:29-43`; `web/lib/client-portal.ts` `isPublicAddress` | Token hash + expiry + visible update; initial DNS lookup; all-addresses public check; redirect error; 8 s timeout; type allowlist | `lookup()` validates then `fetch(url)` resolves again (DNS rebinding between check and connect). `isPublicAddress` misses NAT64 `64:ff9b::/96`, 6to4 `2002::/16`, Teredo `2001::/32`, `100::/64`, documentation/benchmark ranges. Body is fully buffered before the 5 MB check. | SSRF to internal/metadata endpoints via rebinding; memory spike from large upstream body | Pin the validated address in the connection lookup (node https `lookup` option) or use a pinning egress proxy; extend blocked ranges; stream body with byte counter abort >5 MB; tests with mocked lookup | Unit test: mocked lookup returns public then private → connection uses only the validated public address (no second resolution); blocked-range table test; oversize body aborts early |
| SP-05 | P2 | verified | Anonymous `/sign-in` verify action; `web/app/auth-actions.ts:42-46`; `web/lib/access.ts:24-34` | Throttle guard exists for well-formed codes; failure RPC validates hash/kind | Invalid-format code path calls `recordAccessFailure` before `guard('emailVerify')`; any email + malformed code writes a row and triggers the 180-day prune delete, unlimited by IP. `requireMember` also inserts on every request from a disabled/non-member account. | Unauthenticated write amplification / noisy audit data; extra DB load | Move failure recording behind the throttle decision (count and record at most once per limited attempt); throttle `requireMember` failure recording per user/window or dedupe | Test: many malformed-code posts from one IP produce at most the throttle-limited number of failure rows; disabled member burst is bounded |
| SP-06 | P3 | verified | Account email queue RPC, owner; `web/supabase/migrations/20261230160000_account_management.sql` `studio_owner_queue_account_email` | Owner + aal2 check; subject rejects `[[:cntrl:]]`; server cleans body (keeps newline) and length-bounds | DB body check is length only; direct RPC call can store control chars other than newline. Only the MFA owner can call it and the worker/Resend encodes JSON safely. | Low; malformed email body from owner-only path | Reject control chars in `p_body` except `\n` (e.g. `replace`/regex check) and test | DB test: body with `\u0007` returns null; newline body succeeds |
| SP-07 | P3 | verified | Security event attribution, owner UI; `web/supabase/migrations/20261216100000_security_events.sql` `studio_security_event_record`; `web/lib/accounts.ts:317-343` rule E; `web/app/accounts/actions.ts` `recordSecurityEvent` calls | Owner RPCs check uid + aal2; event detail sanitized keys | `studio_security_event_record` always sets `user_id = actor_id = auth.uid()`, so owner actions on another member are stored on the owner's row (target only in `detail.target`). Anomaly rule E (`actor_id !== user_id`) cannot trigger from real writes, and the target member's history lacks owner-initiated changes. | Detection rule ineffective; target-scoped audit trail incomplete (actor attribution itself is correct) | Add owner-only `studio_owner_record_security_event(p_user, p_event, p_detail)` (or record in park/remove RPCs) with target user_id and actor_id = auth.uid(); record account events against the target; keep owner row if desired | DB test: owner parks a staff member → event visible on staff user_id with actor_id = owner; anomaly rule E fires; staff cannot call the new RPC |
| SP-08 | P3 | verified | Service-role read, any member on `/knowledge`; `web/app/knowledge/page.tsx:64-79` | `requireMember()` before page; only known submitted_by/approved_by IDs mapped; page is member-only | Every `/knowledge` load calls `auth.admin.listUsers` (first 200 users) via service role to map author emails; this reads all Auth users' emails (including clients) although only studio-member IDs are returned | Broader service-role read than needed; works only for first 200 users | Use `studio_account_directory` (member-scoped RPC) or a narrow author RPC instead of admin listUsers | Test/code check: `/knowledge` loads author names without `auth.admin.listUsers`; non-member ids never looked up |
| SP-09 | P2 | verified (docs) / blocked (hosted) | Operations; `web/docs/runbooks/`; `web/README.md`; backup/restore/incident | `auth-recovery.md`, `passkey-rollout.md`; 180-day failure retention in RPC | No hosted backup/PITR restore runbook or dated restore drill, no incident owner/escalation with contact path, no per-table retention schedule; cannot test alert path hosted here | Recovery after data loss or breach is undocumented/unrehearsed | Add `docs/runbooks/backup-restore.md`, `incident-response.md`, `retention.md`: RPO/RTO, Supabase PITR steps, Vercel rollback/flag-off, incident owner/escalation, table retention incl. `studio_access_failures` 180 d, `studio_security_events`/notify log; dated staging restore drill and alert-path test | Dated restore drill record in runbook; synthetic security alert reaches owner bar; retention SQL reviewed against docs |

## 5. Prior findings recheck (17 Dec delivery plan)

| ID | Status | Evidence |
| --- | --- | --- |
| SEC-01 preview shares production credentials | **Partial / blocked** | README step 4 (`web/README.md:36`) instructs assigning production credentials to Production only; `.env.example` has no environment matrix; Vercel preview/production env targets are not readable here. Owner must verify and rotate if exposed. |
| SEC-02 shared RLS gate omits active-session check; app fail-open | **Partial** | App fixed: `web/lib/auth-session-gate.ts:26-51` fails closed on error/missing claim; rollout helpers add `studio_auth_session_active()` (`20261219100000_rollout_session_gate.sql:5-15`). Shared `studio_private.project_staff` (`20261208221841_project_supervision.sql:58-64`) and new account RPCs still omit it → SP-01. |
| SEC-03 MFA verify has no app throttle | **Open** | `web/app/auth-actions.ts:58-71` records failures only; `AUTH_LIMITS` has no MFA action → SP-02. |
| SEC-04 public booking has no abuse limit | **Open** | `web/app/book/actions.ts` has honeypot/consent only; API rate limits exist only for `/api/v1` Bearer tokens (`web/lib/booking-api.ts:120-131`) → SP-03. |
| SEC-05 image proxy DNS-rebinding/TOCTOU and range gaps | **Open** | `route.ts:29-43` lookup then `fetch(url)`, incomplete blocked ranges, body buffered before cap → SP-04. |

## 6. Account management security review (new work)

Verified good (with cited checks):
- Owner boundary is server-enforced: `requireOwner()` (`accounts/actions.ts:29-33`) runs before every mutation; service-role admin calls occur only after it (`addMember`, `deleteAccount`, `grantClientAccess`). Staff view: `accounts/page.tsx:66-78` passes only `studio_account_directory` rows and nulls for all owner data; panels limited to `permissions` (`page.tsx:62`).
- All new SQL functions are `security definer set search_path = ''`, revoke from `public, anon`, and check uid + aal2 + enabled owner (except `studio_access_failure_record` which is service-role only and validated, and `studio_account_directory` which is member + aal2 and returns only id/email/role/enabled).
- `studio_access_failures`: RLS enabled, no policies, only `service_role`; hashed email/IP only; validated regex; FK failure falls back to null user; 180-day prune; owner aggregation capped (`p_days` 1–180, 4000 rows).
- Owner RPC guards: cannot park/remove self or the last enabled owner; park/unpark/remove end/delete `auth.sessions`; remove deletes client memberships + membership; queue email is one-shot by `p_request` and inserts one review task + one outbox row with `approved_by = auth.uid()`; worker enforces enabled owner approver and exact approved message.
- Client previews reuse `clientLinkPreview` (client-designated fields only); named viewer preview uses owner-only `studio_client_viewer_admin`; legacy link tokens are never displayed (hash only).
- Tests cover staff/anon/aal1 refusal, self/last-owner protection, queue one-shot, failure table service-only, event scoping (`web/tests/accounts-db.test.ts` 6 tests; `accounts.test.ts` 8 tests).

Issues raised above: SP-01 (no live-session check in new owner RPCs), SP-05 (unauthenticated failure-write path), SP-06 (body control chars at DB), SP-07 (event attribution/anomaly rule E), plus passkey provider failures not recorded in `studio_access_failures` (no email in server action; existing `recordSecurityFailure` alert still covers provider errors).

## 7. Top gaps keeping the lane below 10/10

1. SP-01 + SP-02: close the shared RLS session gate and add an MFA throttle (criteria 1–3).
2. SP-03 + SP-04: add public booking abuse throttling and pin/validate the photo-proxy connection with complete range blocks (criteria 3, 7).
3. SP-05: stop unauthenticated failure-write amplification before the throttle (criterion 3).
4. SP-07: make account-change events target-scoped so the anomaly rule works (criterion 9).
5. SP-09: add backup/restore, incident and retention runbooks with a dated drill record (criterion 10).

## 8. Could not be verified (blocked, not passed)

- Hosted Vercel Preview/Production environment variable scoping (SEC-01) and secret rotation state.
- Hosted Supabase Auth provider rate limits, access-token lifetime, backup/PITR restore and alert-path delivery.
- Real OAuth/Vercel/Resend/Google credentials and logs; no live traffic, no customer data, no offensive testing.
- Whether the one aggregate test failure (`security.test.ts:467`, date-dependent booking slots) masks any
  additional failure: the full log shows 929 tests, 928 pass, 1 fail; the lead should fix and rerun.
