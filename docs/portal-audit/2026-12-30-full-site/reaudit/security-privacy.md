# Re-audit — Security and privacy lane (`portal-security-privacy`)

**Audit:** `2026-12-30-full-site` · **Lane:** security and privacy · **Date:** 30 December 2026
**Target:** `preview/studio-desk-redesign` at `6b9ef9e5` (fix branches security, rollout, accounts, ui, perf, growth merged)
**Prior report:** `../lanes/security-privacy.md` (lane score 4/10 at `8973112d`)
**Contract:** `../contract.md`
**Mode:** Read-only defensive source, migration and test review. No hosted session, no offensive
testing, no customer data, no app code changed (only this file written). No real credentials or
provider calls.

## 1. Method

- Read the contract and the prior lane report, then re-read the merged fixes:
  `web/supabase/migrations/20261230170000_security_session_gate.sql`,
  `20261230174000_accounts_fixes.sql`, `20261230176000_web_measurement.sql`,
  `20261230172000_rollout_fixes.sql` (booking columns), `web/lib/mfa-attempt.ts`,
  `web/lib/pinned-image.ts`, `web/lib/access-failures.ts`, `web/lib/booking-source.ts`,
  `web/lib/signin-email.ts`, `web/lib/security-events.ts`, `web/lib/client-portal.ts`,
  `web/lib/auth-throttle.ts`, `web/lib/auth-session-gate.ts`, `web/lib/access.ts`,
  `web/app/auth-actions.ts`, `web/app/book/actions.ts`, `web/app/client/[token]/photo/[id]/route.ts`,
  `web/app/accounts/actions.ts`, `web/app/knowledge/page.tsx`, `web/app/api/events/route.ts`,
  `web/lib/web-events-route.ts`, `web/docs/runbooks/*.md`, `web/README.md`, `web/.env.example`.
- Ran a static scan of every `create policy` statement in `web/supabase/migrations/*.sql` to find
  policies that enforce membership inline instead of through `studio_private.project_staff` or the
  live-session check. Confirmed the surviving policy definitions by reading the migration files.
- Ran focused checks: `node --experimental-strip-types --test tests/mfa-auth.test.ts
  tests/photo-proxy.test.ts tests/session-gate-db.test.ts` → **7/7 pass** (45 ms–4.2 s).
- Relied on the lead's merged-tree runs: `npm run typecheck` exit 0, `npm run db:check` pass
  (165 migrations), full `npm test` **991/991 pass**. Did not rerun the full suite or the build.

## 2. Finding recheck

| Prior ID | Status at `6b9ef9e5` | Evidence |
| --- | --- | --- |
| SP-01 / SEC-02 shared session gate | **Partial** | `project_staff` now requires `studio_auth_session_active()` (`20261230170000_security_session_gate.sql:8-16`); all 10 account RPCs (`studio_account_directory` + 9 `studio_owner_*`) and `studio_project_client_payment` check uid + aal2 + live session; `studio_web_measurement_summary` too. Test `session-gate-db.test.ts:55` proves revoked-session refusal for `project_staff`, `studio_owner_account_list`, `studio_owner_security_events`, `studio_owner_park_member` and `studio_account_directory`. **Residual SP-01R:** many RLS policies enforce membership inline and bypass `project_staff`, so a revoked-session token still passes them (see §3). |
| SP-02 / SEC-03 MFA throttle | **Fixed** | `AUTH_LIMITS.mfaVerify` / `mfaEnroll` (`auth-throttle.ts`), `withMfaThrottle` hashes `uid:ip` and checks before the provider call, fails closed when limited/unavailable (`mfa-attempt.ts:18-27`, `auth-actions.ts:79-90,101-116`); generic message; tests in `mfa-auth.test.ts:11`. |
| SP-03 / SEC-04 booking abuse limit | **Fixed** | `guardBooking` runs before any closures read, slot check, insert or calendar call (`book/actions.ts:33-41`, `booking-source.ts:16-23`); hashed IP (`booking` 10/600 s) and hashed email (`bookingEmail` 5/600 s) buckets; generic message; no rows or calendar call on limit. Unit coverage via `booking-source.test.ts`. |
| SP-04 / SEC-05 image proxy SSRF | **Fixed** | `fetchPublicImage` resolves DNS once, refuses any non-public answer, pins the socket `lookup` to the validated address, refuses redirects/non-images, streams with a 5 MB abort (`pinned-image.ts:39-164`). `isPublicAddress` now blocks NAT64, 6to4, Teredo, ORCHID, discard-only, documentation, benchmarking, ULA/site-local/multicast and IPv4-embedded forms (`client-portal.ts:208-316`). Tests `photo-proxy.test.ts` (blocked-range table, second-answer ignored/pinned, oversize abort). |
| SP-05 failure-write amplification | **Fixed** | `verifyCode` consumes the per-IP `emailVerify` throttle before recording a malformed code (`auth-actions.ts:58-68`). `recordAccessFailure` dedupes identical failures for 60 s in `claimFailureSlot` with a bounded 5,000-key map and releases the slot on send error (`access-failures.ts:44-115`), covering `requireMember` bursts. Test `mfa-auth.test.ts:44`. |
| SP-06 account email control chars | **Fixed** | `studio_owner_queue_account_email` rejects any control character except newline in the body (`20261230174000_accounts_fixes.sql:120`) and keeps the subject check; final definition applies after the session-gate copy. Test `accounts-db.test.ts:414`. |
| SP-07 target-scoped owner events | **Fixed** | New owner-only `studio_owner_record_security_event(p_user, p_event, p_detail)` stores `user_id = target`, `actor_id = owner`, allowlisted event kinds and rebuilt detail (`20261230174000_accounts_fixes.sql:147-194`); account actions call it for add/unpark/park/delete/revoke/grant (`accounts/actions.ts:73-324`). Test `accounts-db.test.ts:444-486` proves target/actor attribution, staff/anon refusal and owner listing; `accounts.test.ts` covers anomaly rule E. |
| SP-08 knowledge `admin.listUsers` | **Fixed** | `app/knowledge/page.tsx:72` maps author emails through member-scoped `studio_account_directory` RPC; no `auth.admin.listUsers` in the knowledge page. |
| SP-09 / OPS-04 recovery, incident, retention runbooks | **Partial / blocked drill** | Added `web/docs/runbooks/backup-restore.md`, `incident-response.md`, `retention.md`, `performance-and-alerting.md` and an index; README links them. They state RPO 24 h / RTO 4 h, Supabase restore and Vercel rollback steps, incident roles, containment/key rotation, per-table retention (180 d failures and web events, 90 d session metadata, 30 d worker runs, security-events window open), and record the local 165-migration replay. Hosted restore drill and live alert-path test are marked **not run — owner action**. `studio_security_events` has no automatic prune yet (owner decision recorded in `retention.md`). |
| SEC-01 preview shares production credentials | **Partial / blocked** | README step 4 still says assign production credentials to Production only; `.env.example` still has no environment-scope matrix; Vercel preview/production variable scopes are owner-only and not readable here. Owner must verify and rotate if ever exposed. |

## 3. Remaining and new findings

| ID | Sev | Evidence | Where | Observed vs expected | Risk | Fix | Verification |
| --- | --- | --- | --- | --- | --- | --- | --- |
| SP-01R | P2 | **verified** (source scan) | `supabase/migrations/20261213000000_agent_handoffs.sql:12-23` (`studio_tasks_read`), `20261208221841_project_supervision.sql:80-93` (`studio_tasks_create`), `20261213000000_agent_handoffs.sql:62-74` (`studio_handoffs_read`), `20261208214334_studio_desk.sql:81-87` (`studio_outbox_read`), `20261215150000_task_question_outbox.sql:132-140` (`studio_outbox_approve`), `20261215090000_task_questions.sql:32-45` (`studio_task_questions_read`), `20261213210000_michael_chat.sql:25` (`studio_chat_owner_read`), `20261214173000_agent_memory.sql:25` (`studio_agent_memory_owner`), `20261215210000_feed_actions.sql:14` (`studio_feed_dismissals_owner_read`), `20261216170000_team_chat.sql:36,44` (`studio_team_messages_owner_read`, `studio_team_reads_owner`), `20261208214334_studio_desk.sql:59-60` (`studio_members_self`) | These policies check `auth.jwt() ->> 'aal' = 'aal2'` and `exists (select 1 from studio_members ...)` inline (or only `user_id = auth.uid()` for `studio_members_self`) and never call `project_staff`/`studio_auth_session_active()`. A revoked-session or parked-member JWT can still read/insert directly through PostgREST on tasks, handoffs, task questions, outbox, chat, agent memory, team messages and feed dismissals until token expiry. Expected: every staff/owner RLS policy uses the live-session-gated predicate. | Revoked-session access window remains on core task/content tables; contradicts the SP-01 remediation scope. | New numbered migration recreating these policies with `(select studio_private.project_staff(owner_only))` or adding `and coalesce(public.studio_auth_session_active(), false)`; keep existing role/oscar/owner-only conditions. | PGlite test: delete `auth.sessions` row, keep aal2 JWT → `select`/`insert` on `studio_tasks`, `select` on `studio_handoffs` and `studio_outbox` return nothing/refused; live session still passes. |
| SP-10 | P3 | **verified** (source) | `web/app/passkey-actions.ts` (verification failures call the provider/alert path, not `recordAccessFailure`); compare `auth-actions.ts:86-91` | Failed passkey verification attempts do not appear in `studio_access_failures`, so the owner's `/accounts` failure/anomaly view omits them. Expected: passkey verify failures recorded against the member (hashed email, kind `passkey`) or explicitly documented as provider-only. | Repeated passkey guessing is visible only through provider limits and the generic security alert. | After a failed passkey verify, call `recordAccessFailure({ email/uid, userId, kind: 'mfa_code' or new passkey kind, ip })`; add kind/label and a test. | Unit test: failed passkey verify records one deduped failure row; owner failures view includes it. |
| SP-11 | P3 | **verified** (source) | `web/lib/access-failures.ts:44-80` | Failure dedupe is an in-memory map per server instance and resets on cold start, so bursts spread across instances can write up to one row per instance per 60 s. | Bounded write reduction is not global; the failure table can still grow faster than one row/minute under multi-instance load. | If stricter, move the dedupe to a unique bucket/upsert in `studio_access_failure_record` (for example a 1-minute bucket) and keep the in-memory fast path. | Concurrent multi-instance simulation or SQL test shows one row per bucket per minute. |
| SP-12 | P3 | **verified** (source) | `20261230174000_accounts_fixes.sql:170-176` | `(p_detail->>'count')::int` is evaluated when `jsonb_typeof = 'number'`; a fractional or out-of-range number raises a cast error inside the owner RPC. | Owner-only malformed call errors instead of returning false; no privilege impact. | Guard with a range/format check (for example `(p_detail->>'count') ~ '^[0-9]{1,6}$'`). | DB test: `{"count": 1e20}` returns false without raising; valid count stores. |
| SP-13 | P3 | **verified** (source) | `web/lib/booking-source.ts:16-23`, `web/lib/auth-throttle.ts:28-43`, `web/lib/web-events-route.ts:47-55` | Sign-in, booking and web-event throttles treat a throttle-store error as `unavailable` and allow the request (fail open). MFA fails closed. | If the throttle RPC is unavailable, booking/sign-in/beacon abuse limits are inactive until it recovers. | Accepted availability trade-off; document it beside the runbook and consider fail-closed for `booking`/`bookingEmail` if spam is ever observed. | Documented; optional test for fail-closed mode. |

## 4. Scores (rubric: 10 only when every criterion is fully met with evidence)

| # | Criterion | Score | Evidence |
| --- | --- | --- | --- |
| 1 | Authentication and live-session gate | **8** | App gate fails closed (`auth-session-gate.ts`), `project_staff`, all 10 account RPCs, `studio_project_client_payment` and the measurement summary require a live session and are tested; **SP-01R** inline-membership policies still bypass the gate. |
| 2 | MFA/passkey and step-up | **9** | aal2 required for staff/owner policies and owner RPCs; passkey options/verify throttled; MFA verify/enroll throttled before the provider and fail closed; tests. Passkey failures still not in the failure table (SP-10). |
| 3 | Throttles and abuse limits | **9** | Hashed sign-in, MFA, passkey, booking (IP + email) and `/api/events` buckets; booking limit runs before every read/write/calendar call; failure recording throttled and deduped. Residual fail-open on throttle-store error (SP-13) and per-instance dedupe (SP-11). |
| 4 | RLS and tenant/record scoping | **8** | Explicit RLS on all tables including new `studio_access_failures` and `studio_web_events` (service-only); owner/staff/client scoping tested; client eligibility now excludes parked members and park clears client grants. Residual SP-01R and legacy `studio_documents_read`/`studio_email_templates_read`/`studio_document_revisions_read`/`studio_email_template_revisions_read` (`20261211130000_company_knowledge.sql:47-57`, `20261211160000_email_templates.sql:44-53`) let any aal2 JWT — including a removed member with an unexpired token — read approved documents/templates and their own submissions. |
| 5 | Service-role use owner-checked and least-privilege | **9** | Every account Admin API call runs after `requireOwner()` (aal2 owner + live session via app gate); orphan Auth users are cleaned up or recorded (`accounts/actions.ts:65-77`); knowledge no longer calls `admin.listUsers`. Pre-existing `lib/access-digest.ts:80` worker lookup (200-user page, member-scoped digest) remains a minor least-privilege note. |
| 6 | Secrets, write-only forms, logs without secrets/PII | **9** | Write-only integration settings; failure and web-event tables store hashes/allowlists only; sign-in email cookie is httpOnly/SameSite=Lax/15 min/secure in production, cleared on success; owner events rebuilt from an allowlist. Unsalted 40-hex email hash in `studio_access_failures` still allows offline confirmation of a known address. |
| 7 | Input/output handling, XSS and SSRF | **9** | Photo proxy pinned DNS, full blocked-range table, no redirects, image type allowlist, streaming 5 MB cap; owner email body rejects control chars except newline; booking source tokens sanitised; measurement payload allowlisted and size-capped. Minor SP-12 cast issue. |
| 8 | Capability-link and client-data privacy | **10** | Token hashes only with expiry/revocation; named viewer requires verified email + active membership + expiry + published view + non-member (`20261230174000_accounts_fixes.sql:14-37`); `clientLinkPreview` uses client-designated fields only; previews owner-only; read errors now show unavailable with retry instead of 404; no PII in new measurement fields. |
| 9 | Audit events, failed-attempt recording, anomalies | **9** | Target-scoped owner events with owner as actor make anomaly rule E fire from real writes (test `accounts-db.test.ts:444`); failures deduped and hashed; anomalies cover bursts/parked/unknown/refused/other-actor/new-country/sign-out (tests). Passkey failures not recorded (SP-10). |
| 10 | Backup/restore, retention and incident runbooks demonstrably usable | **8** | Complete, specific runbooks with RPO/RTO, restore, rollback, roles, containment and per-table retention; local 165-migration replay recorded. Hosted restore drill and live alert-path test are **not run (blocked)**; security-events retention window still an owner decision. |

**Lane score = minimum criterion = 8/10** (up from 4/10 at `8973112d`). Not 10/10: criterion 1 and 4
need SP-01R closed, criterion 10 needs the hosted drill and alert-path test (owner).

## 5. Blocked (not passed)

- Hosted Vercel Preview/Production variable scoping and rotation state (SEC-01).
- Hosted Supabase Auth provider rate limits, access-token lifetime, backup/PITR restore and alert delivery.
- Real Resend/Google/Mem0/Vercel connectors, provider logs, image-proxy traffic to real third-party hosts.
- Browser/keyboard check of sign-in pages, MFA form and unavailable client views.

## 6. Top gaps keeping this lane below 10/10

1. **SP-01R (P2):** add the live-session gate to the inline-membership RLS policies (tasks, handoffs,
   outbox, task questions, chat, memory, team messages, feed dismissals, `studio_members_self`) and to
   the approved-document/template read policies so removed members cannot read them; add a PGlite
   revoked-session test for `studio_tasks`.
2. **SP-09 hosted evidence (blocked, owner):** run and record the Supabase restore drill and the
   synthetic alert-path/uptime-monitor test; decide the `studio_security_events` retention window.
3. **SP-10/SP-12/SP-13 polish:** record passkey verification failures; tighten the owner-event `count`
   cast; document or close the throttle fail-open trade-off.
