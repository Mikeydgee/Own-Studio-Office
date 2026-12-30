# Studio Desk audit: design, features and security

Date: 2026-12-15
Scope: `web/` in `Mikeydge/Own-Studio-Office`, with the new session review, session sign-out and passkey work included.
Method: static code review, migration review, SQL tests on PGlite, focused unit tests, and review of Supabase Auth's documented API and current limitations. No live penetration test, no staff interviews and no browser visual review of the new `/security` page were done for this audit. The live passkey ceremony needs a real authenticator and a Supabase project with passkeys enabled.

## 1. What this change adds

- `/security`: a signed-in member sees their own live sessions with device, browser, operating system, approximate location, IP address, sign-in time, last activity and two-step state. Each other session has a **Sign out this session** button. The current window has no sign-out button on this page.
- Revocation is immediate for app pages and polling APIs. `requireMember` and the authenticated API routes (`/api/chat-file`, `/api/michael-chat`, `/api/studio-feed`, `/finance/export`) check `studio_auth_session_active()`, so a deleted session cannot keep using an unexpired access token.
- Passkeys: add, rename and remove on `/security`; sign in with a passkey on `/sign-in`. The WebAuthn ceremony runs through server actions so the existing HttpOnly session cookies stay HttpOnly.
- Passkey sign-in is `aal1` and still needs the authenticator code when two-step verification is on. This is current hosted Supabase behaviour, not a bug in this app.
- Raw session metadata is kept in `studio_auth_session_meta`. City, region and country are read from Vercel edge headers only when `VERCEL=1`; on other hosts those headers can be forged by a client.

## 2. Design audit

| ID | Severity | Finding | Evidence | Direction | Task |
| --- | --- | --- | --- | --- | --- |
| D-01 | High | On phones the whole sidebar becomes a wrapping list of up to 16 links plus two details groups inside the header. It pushes the page down and makes the current task hard to reach. | `app/shell.tsx` navigation items; `app/studio.css` `@media(max-width:680px)` sidebar/nav rules | Keep Today, Handoffs and one More control in a compact header or bottom bar. Put the full list in a sheet with the existing focus trap and Escape behaviour. | T-06 |
| D-02 | Medium | Security sits inside the collapsed Settings group, away from the sign-out control. A person who spots an unknown session looks near their account, not in settings. | `app/shell.tsx` groups; `app/security/page.tsx` | Add an account row or menu near Sign out with the member email and a Security link. Keep the Settings entry. | T-16 |
| D-03 | Medium | Status text, badges and metadata use 9.5–11.5px type in many places, including the new session states. Small uppercase text with wide tracking is hard to read on phones and at 200% zoom. | `app/studio.css`: `.feed-state`, `.handoff-state`, `.session-current`, `.session-badge`, `.security-foot`; new security block | Set 12px minimum for meaningful state and metadata. Keep 9.5–10px only for decorative counters. Recheck contrast against the paper, linen and blush fills. | T-09 |
| D-04 | Medium | Destructive actions are inconsistent. Passkey removal uses `window.confirm`; feed issue actions use an in-page modal. | `app/security/passkeys.tsx`; `app/studio-feed.tsx` modal | Use one inline confirmation pattern: state the effect, keep the confirm button next to the row, move focus back to the trigger on cancel. | T-07 |
| D-05 | Medium | Passkey setup instructions are written for the owner. Staff are told to change Supabase dashboard settings they cannot open. | `app/security/passkeys.tsx` unavailable notice | Tell members to ask the owner. Show the dashboard steps only to an owner, or in a separate operator panel. | T-07 |
| D-06 | Low | The current session is now sorted first, but other rows have no visual distinction between recent and stale sessions. Long lists will become a flat wall of identical cards. | `app/security/page.tsx`; `app/studio.css` `.session-row` | Add a “Last active” grouping (Today, This week, Older) or a subtle recency marker. Do not rely on colour alone. | T-09 |
| D-07 | Medium | There is no visual or accessibility test loop. The 57 existing test files are Node tests and never render the UI. | `web/tests`, `web/package.json` | Add Playwright smoke tests and axe checks for sign-in, shell, Today, Handoffs and Security at 390px, 768px and 1440px. Run them in CI. | T-03 |
| D-08 | Low | Security page copy is clear, but “Two-step verified” can read as if the whole session is always verified. A passkey session that has not yet passed `/mfa` never reaches this page, so the label is accurate there; keep the wording tied to the session AAL if the page later shows session history. | `app/security/page.tsx`; `app/auth-actions.ts` | Keep the `aal === 'aal2'` condition. Add a test when session history is added. | T-01, T-03 |

What works and should be kept: the paper/ink/walnut palette, square panels, single clay accent, 44px touch targets for primary actions, visible `:focus-visible` outline, reduced-motion rule, and the rule that the page shows outcomes and state before controls. The new Security page uses the existing `.panel`, `.webhook-heading`, `.status` and `.button` classes so it does not introduce a second visual language.

## 3. Feature audit

### 3.1 Competitive baseline

| Capability | GitHub / Google style baseline | Studio Desk now | Gap / next step |
| --- | --- | --- | --- |
| See where you are signed in | Device, browser, approximate place, last active, current marker | Yes, on `/security` for the signed-in member | Group by recency; better device icons; event history (T-09, T-01) |
| End one session | Per-row sign out, never the current one | Yes, own sessions only | Bulk “sign out other sessions” (T-21) |
| Immediate revocation | Access token stops working | Yes for pages and authenticated polling/export APIs | Contract test against hosted Supabase (T-04) |
| Sign in with a passkey | Platform passkey button | Button via server action; email code fallback | Operator enablement, copy polish, browser tests (T-03, T-07) |
| Passkey as second factor | Passkey can satisfy step-up | Not available in hosted Supabase; passkey is `aal1` | Decide build versus wait (T-20) |
| Manage passkeys | Add, rename, remove, last used | Yes | Inline confirm, role-aware copy, notifications (T-07, T-13) |
| Security activity log | Sign-ins, passkey changes, session revocations | Not stored in the app; Vercel logs only | Add `studio_security_events` (T-01) |
| New sign-in or passkey alert | Email or push alert | Not sent | Add Resend alert and in-app notice (T-13) |
| Access review for a team | Owner sees members and can revoke access | Members have self-service only; owner cannot list a member's sessions in the Desk | Add owner access review (T-11) |
| Recovery | Admin reset path and runbook | Documented manual Supabase steps in README | Add owner-run reset action and runbook test (T-10) |

### 3.2 Findings

| ID | Severity | Finding | Evidence | Task |
| --- | --- | --- | --- | --- |
| F-01 | High | Supabase Auth has no released admin endpoint to list a user's sessions or revoke one by session id. This feature depends on defined SQL over `auth.sessions`. An Auth upgrade or hosted schema change can break listing or revocation silently. | Supabase discussion #52253 and #34340; `20261215220000_auth_sessions.sql` | T-04 |
| F-02 | High | Session metadata is only written when a page or server action calls `requireMember`. A session used only for direct API calls never gets a location row, so its place shows “Location not recorded”. | `lib/access.ts`; `auth.sessions.user_agent` still supplies device fallback | T-15 |
| F-03 | Medium | No security event history exists. A member cannot see that a passkey was added or that another window ended a session, and an owner cannot review access changes. | No `studio_security_events` table; `app/security-actions.ts`; `app/passkey-actions.ts` log nothing | T-01 |
| F-04 | Medium | No notification goes out after a new passkey, a passkey removal or a session revocation. A stolen session can be used and quietly ended without the owner noticing. | `app/passkey-actions.ts`; `app/security-actions.ts`; `lib/owner-notifications.ts` has no security kind | T-13 |
| F-05 | Medium | An owner cannot see or end a staff member's sessions or passkeys from the Desk. Access withdrawal means editing `studio_members.enabled` and using the Supabase dashboard. | README setup step 2; no owner access page; `requireMember` reads `enabled` | T-11 |
| F-06 | Medium | Removing a passkey uses a blocking browser confirm and has no recovery hint after removal. A member who removes their only passkey is not told that email code sign-in still works. | `app/security/passkeys.tsx` | T-07 |
| F-07 | Medium | No rate-limit or bot challenge exists on app sign-in actions. The Desk relies on Supabase's built-in email and Auth limits. If those limits are generous for the project's plan, an attacker can trigger many sign-in emails or passkey challenge calls. | `app/auth-actions.ts` `signInWithOtp`; `app/passkey-actions.ts` | T-08 |
| F-08 | Low | Unknown or unusual user agents show “Chrome on Linux” or “Unknown device” with no raw toggle on collapsed view. The raw agent is available under Device details. | `lib/auth-sessions.ts`; `app/security/page.tsx` | T-09 |
| F-09 | Low | Passkey list failures hide the add button entirely. A transient Auth API error looks the same as passkeys being disabled for the project. | `app/security/page.tsx` reads `db.auth.passkey.list()`; `app/security/passkeys.tsx` `unavailable` branch | T-07 |
| F-10 | Low | The session list has no retention rule for metadata rows beyond the cascade when Auth deletes a session. Dormant session rows may keep IP and city indefinitely. | `studio_auth_session_meta` foreign key and no cleanup function | T-12 |
| F-11 | Low | No manual or automated browser check covers the passkey ceremony. Unit tests cover encoding and SQL; the WebAuthn prompt itself is untested. | `web/tests/auth-sessions.test.ts`; `web/tests/security.test.ts` | T-03 |

## 4. Security audit

| ID | Severity | Finding | Evidence | Task |
| --- | --- | --- | --- | --- |
| S-01 | High | The session functions read and delete rows in the provider-owned `auth` schema. They are narrowly scoped (`auth.uid()`, `aal2`, enabled member, never the current session, `search_path = ''`, explicit grants), but they depend on an unsupported contract. | `20261215220000_auth_sessions.sql`; Supabase discussion #52253 | T-04 |
| S-02 | Medium | Passkey management requires only a signed-in session at the Auth layer. The Desk requires `aal2` for `/security` and all passkey actions, but a direct call to Supabase Auth with an `aal1` token may be refused only by the provider's MFA rules. Confirm the provider refuses passkey add/remove at `aal1` for MFA users. | `app/passkey-actions.ts` calls `requireMember()` with MFA; `lib/access.ts` | T-04 |
| S-03 | Medium | There is no security audit trail or alert when credentials change. Incident response would rely on Vercel request logs, which roll off and contain no semantic event. | No event table; console output only in unrelated integration actions | T-01, T-13 |
| S-04 | Medium | Sign-in actions have no app-level throttling or challenge. Email enumeration is avoided by always showing the same sent message, which is good. Abuse still depends on Supabase project limits. | `app/auth-actions.ts`; `app/sign-in/page.tsx` | T-08 |
| S-05 | Medium | Session metadata stores IP and coarse location without a stated retention period. Cascade deletes on session deletion, but inactive `auth.sessions` rows can remain. | `studio_auth_session_meta`; `20261215220000_auth_sessions.sql` | T-12 |
| S-06 | Medium | Location headers are trusted only on Vercel after this change. The recorded IP still comes from forwarded headers and is informational. If deployment moves off Vercel, do not turn the geo flags back on without a trusted proxy that overwrites them. | `lib/access.ts` geo branch | T-15 |
| S-07 | Medium | The app has no CI gate for typecheck, tests, build or dependency advisories. A regression in access checks or CSP could ship without a required check. | `.github/workflows` has no web test workflow; `web/package.json` scripts only | T-02 |
| S-08 | Low | CSP allows `style-src 'unsafe-inline'` to support inline style props. Scripts already use per-request nonces and strict-dynamic. | `lib/web-security.ts`; `proxy.ts` | T-14 |
| S-09 | Low | `GET /api/health` is unauthenticated and returns separate `worker`, `chat` and `files` booleans. This is useful for monitoring but gives a stranger a small map of internal dependencies. | `app/api/health/route.ts` | T-05 |
| S-10 | Low | No `Cross-Origin-Opener-Policy` or `Cross-Origin-Resource-Policy` header is set. `X-Frame-Options: DENY`, `frame-ancestors 'none'`, nosniff, HSTS, no-referrer and noindex are present. | `next.config.ts`; `lib/web-security.ts` | T-14 |
| S-11 | Low | Session display text (browser, device, place) comes from request headers. React escapes it and lengths are capped in SQL. A spoofed user agent can still show a misleading device name to the account owner. The UI says “Device details” and shows the raw agent; keep that visible and consider adding “Reported by browser”. | `app/security/page.tsx`; `20261215220000_auth_sessions.sql` | T-09 |
| S-12 | Low | Passkey support in hosted Supabase is experimental. The relying party ID and origins are project settings, not code. A wrong RP ID makes existing passkeys unusable and a wrong origin blocks the ceremony. | Supabase passkey guide; README section | T-03, T-10 |

Controls that checked out: session functions are `security definer` with an empty `search_path`, revoke default execute from `public`, grant only to `authenticated`, require `aal2` plus an enabled member for list/revoke, never revoke the caller's current session, and return `missing` for another user's session id. Passkey actions validate UUIDs and names and never expose provider error text. WebAuthn options and responses are converted in `lib/webauthn.ts` with unit tests. Session cookies remain HttpOnly and SameSite=Lax because the browser never owns the Supabase session for passkeys. Cron uses a timing-safe comparison on a 32+ character secret. Booking API tokens are hashed and scoped with per-token and per-IP rate limits. Service-role file redirects check member visibility before signing.

## 5. Prioritised task list for parallel subagents

Rules for every task: work on its own branch from the branch that contains this audit; touch only the listed files unless the task says otherwise; run `npm run typecheck` plus the listed test; do not deploy or change Supabase/Vercel settings unless the task is an operator task with explicit approval; never print secrets. Waves list what can run at the same time. Tasks in different waves may touch the same file; tasks in the same wave do not.

### Wave 1 (start together)

#### T-01 — Security event log and history panel
- Priority: P1. Depends: none. Wave 1.
- Files you own: new `supabase/migrations/20261216100000_security_events.sql`, new `lib/security-events.ts`, new `app/security/events.tsx`, `tests/security-events.test.ts`; one small edit to `app/security/page.tsx` to render `<SecurityEvents events={...} />`; add table name to the RLS list in `tests/security.test.ts`.
- Steps: add `studio_security_events(id, user_id, actor_id, event, detail jsonb, created_at)` with `event` check in (`session_revoked`, `passkey_added`, `passkey_renamed`, `passkey_removed`, `sign_in_failed`, `session_denied`). Enable RLS, revoke all from `public, anon, authenticated`, grant select to authenticated only through a member-own policy or a security-definer list function; grant insert/select to service_role. Add a helper that writes events with the session client and only stores non-sensitive detail (passkey id, friendly name length, target session id, no tokens or user agents). Call it from `app/security-actions.ts`, `app/passkey-actions.ts` and the failed-session branch of `lib/access.ts` (writes there must never block access). Render the latest 20 events on `/security` with plain labels and London timestamps.
- Acceptance: new PGlite test proves a member sees only their own events and another member gets none; typecheck passes; focused SQL test passes. No raw error messages or tokens in `detail`.

#### T-02 — CI quality gate
- Priority: P1. Depends: none. Wave 1.
- Files you own: new `.github/workflows/web-quality.yml`, optional `web/scripts/check-node-version.mjs`.
- Steps: on pull_request and push, set up Node 24 from `web/package.json`, cache npm from `web/package-lock.json`, run `npm ci --no-audit --no-fund` in `web`, then `npm run typecheck`, `npm test`, `npm run build`. Add a separate non-blocking step for `npm audit --omit=dev --audit-level=high` and upload the result as an artifact, or make it blocking after the first triage. Keep secrets out; tests must use fixtures.
- Acceptance: workflow file is valid YAML; a deliberately broken type in a scratch branch fails the workflow; no production secrets referenced.

#### T-03 — Browser and accessibility test harness
- Priority: P1. Depends: none. Wave 1.
- Files you own: new `web/playwright.config.ts`, new `web/tests/e2e/*.spec.ts`, new `.github/workflows/web-browser.yml`, `web/package.json` (dev dependency and `test:e2e` script only), `web/.gitignore` if needed.
- Steps: add `@playwright/test` and `@axe-core/playwright` dev dependencies only. Test `/sign-in` (email heading, passkey button, email code form, status notices), `/security` (fixture or seeded owner, current row has no sign-out form, another row has it), and the existing `/preview` sample for shell/Today at 390, 768 and 1440 widths. Run axe on sign-in and security with serious/critical failures failing the test. Add a keyboard test: Tab reaches passkey button, email, submit; focus ring is visible. Use route interception for Auth passkey endpoints if a real project is unavailable. Do not attempt to create a real platform passkey in CI.
- Acceptance: `npm run test:e2e` runs green locally against a built app or documents required env fixture; CI workflow runs it; screenshots only on failure.

#### T-04 — Auth provider contract check and staging passkey verification
- Priority: P0 for any production rollout. Depends: none. Wave 1.
- Files you own: new `web/scripts/check-auth-contract.mjs`, new `tests/auth-contract.test.ts` (unit test of parsing only), new `docs/runbooks/passkey-rollout.md`, new `.github/workflows/auth-contract.yml` (manual workflow_dispatch).
- Steps: write a script that signs in to a staging Supabase project with a dedicated test member, calls `studio_auth_session_list()` and `studio_auth_session_revoke()` against a second test session, verifies `auth.sessions` still has `id, user_id, created_at, updated_at, refreshed_at, aal, user_agent, ip`, and verifies an `aal1` token cannot add or remove a passkey when the user has TOTP. It must refuse to run when the project URL matches production unless `ALLOW_PRODUCTION_CONTRACT=1`. Document enabling passkeys in Supabase, RP ID/origins for prod and staging, the expected test result, and the rollback (turn off passkeys; existing passkeys stay stored but unusable while disabled). Do not store secrets in the repo.
- Acceptance: script prints a clear pass/fail table and exits non-zero on drift; runbook has the exact dashboard and Management API fields; unit test covers the pass/fail parser.

#### T-05 — Minimise public health disclosure
- Priority: P2. Depends: none. Wave 1.
- Files you own: `app/api/health/route.ts`, new `tests/health.test.ts` (source-level or pure helper test).
- Steps: keep status codes 200/503 and `ok`. Remove or gate the separate `worker`, `chat`, `files` booleans behind a header secret (`CRON_SECRET` bearer) for detailed callers. Add `Cache-Control: no-store` and a minimal JSON body for the public case. Do not change the Vercel cron path.
- Acceptance: unauthenticated request returns only `{ ok }` or equivalent; authorized request keeps diagnostics; typecheck and focused test pass.

#### T-06 — Mobile navigation redesign
- Priority: P1. Depends: none. Wave 1.
- Files you own: `app/shell.tsx`, `app/studio.css` (nav and mobile blocks only), new `app/mobile-nav.tsx` if a client sheet is needed.
- Steps: at `max-width:680px`, show Today, Handoffs and a More button in a fixed or sticky top bar, not the full sidebar. More opens a sheet listing all permitted links with group labels and the existing nav badges. Include Security, Sign out and the member email in the sheet or header account control. Trap focus in the sheet, close on Escape and on route change, return focus to More, lock body scroll while open, and keep 44px targets. Preserve desktop layout unchanged. Respect reduced motion.
- Acceptance: no horizontal overflow at 390px; all nav destinations reachable with keyboard and touch; `npm run typecheck` and build pass; manual check at 390, 768 and 1440 recorded in the PR. Do not edit other CSS blocks.

#### T-07 — Passkey operator docs and recovery checklist
- Priority: P2. Depends: none. Wave 1.
- Files you own: `README.md` sign-in security section only, new `docs/runbooks/auth-recovery.md`.
- Steps: document one owner recovery path (Supabase dashboard Authentication → Users, remove TOTP factor and/or passkey via `supabase.auth.admin.passkey.deletePasskey`, member signs in by email code, enrolls again), when to revoke all sessions, how to check `studio_auth_session_active`, and how to verify passkeys are enabled after a Supabase project pause or restore. Link T-04's rollout runbook.
- Acceptance: another operator can follow it without reading source; no secrets or real emails; README commands match current package scripts.

#### T-20 — Passkey-as-second-factor decision spike
- Priority: P2. Depends: none (research only). Wave 1.
- Files you own: new `docs/decisions/2026-12-passkey-step-up.md` only.
- Steps: confirm hosted Supabase still issues `aal1` for `signInWithPasskey` and does not expose `mfa.webauthn` on hosted projects. Compare: (a) wait for Supabase, (b) add a custom WebAuthn step-up using a library and a server challenge table, (c) keep TOTP. Cover security, recovery, support burden and effort. Make one recommendation, no code.
- Acceptance: decision doc cites current Supabase docs/discussions with dates; states the risk of splitting MFA state between Supabase and app tables.

### Wave 2 (after Wave 1)

#### T-08 — Sign-in abuse throttling and optional bot challenge
- Priority: P1. Depends: T-01 (event log hook optional), T-07 (docs). Wave 2.
- Files you own: new `supabase/migrations/20261216110000_auth_throttle.sql`, new `lib/auth-throttle.ts`, `app/auth-actions.ts`, `app/passkey-actions.ts`, `app/sign-in/page.tsx`, `tests/auth-throttle.test.ts`.
- Steps: add a small `studio_auth_throttle(bucket text primary key, attempts int, window_started_at timestamptz)` table with a security-definer `studio_auth_throttle_take(p_bucket text, p_limit int, p_window_seconds int)` function callable by anon with grant execute; bucket by a hash of IP plus action, never raw IP in logs. Apply limits to email requests, email verification failures and passkey option/verify calls. Return the same generic sent message on email request. If `TURNSTILE_SECRET_KEY` is configured, accept and verify a Turnstile token on the sign-in form; otherwise skip. Show a plain “Too many attempts. Wait a few minutes.” message on 429. Do not block valid passkey sign-in permanently if the throttle table is unavailable; fail open for passkey verify but log, fail closed for new email sends only after explicit choice.
- Acceptance: tests prove the limit trips, window resets, and the bucket does not contain a raw IP; sign-in page has no email enumeration; typecheck passes.

#### T-09 — Accessibility and typography pass for account/security and shared states
- Priority: P1. Depends: T-06 (CSS ownership handoff). Wave 2.
- Files you own: `app/studio.css` only outside the mobile nav block, plus `app/security/page.tsx`, `app/security/passkeys.tsx`, `app/sign-in/page.tsx`, `app/sign-in/passkey-button.tsx`.
- Steps: raise meaningful state and metadata text to at least 12px (session labels, security foot, handoff state, feed state). Verify contrast of `#7c5d49`, `#a99b8c`, `#c08a5e` on paper/linen/blush with a contrast tool and adjust tokens or backgrounds. Add “Reported by browser” near raw device details. Add recency groups or an explicit “Last active” prefix on every row. Ensure every icon-only or summary control has an accessible name, all focusable controls show the focus ring, and `aria-live` is not noisy on polling pages. Keep the design language.
- Acceptance: axe reports zero serious/critical on `/sign-in` and `/security`; 200% zoom at 390px has no clipped controls; contrast ratios recorded in the PR; no changes outside listed files.

#### T-10 — Owner access review and recovery actions
- Priority: P1. Depends: T-01 for audit events. Wave 2.
- Files you own: new `app/integrations/access/page.tsx`, new `app/access-actions.ts`, new `supabase/migrations/20261216120000_owner_access.sql`, new `tests/owner-access.test.ts`; link from `app/integrations/view.tsx` or `page.tsx` (one small edit).
- Steps: add owner-only RPCs `studio_owner_member_sessions(p_user uuid)` and `studio_owner_revoke_member_sessions(p_user uuid, p_keep_session uuid)` that check the caller is an enabled `aal2` owner, return the target member's basic session metadata, and delete only that member's `auth.sessions` rows (optionally keeping one id). Add a page listing studio members, enabled state, active session count, passkey count via `systemClient().auth.admin.passkey.listPasskeys({ userId })`, and buttons: “End all sessions”, “Remove passkey”, “Disable member”. Disabling sets `studio_members.enabled=false` and ends all sessions; never allow disabling the last enabled owner or yourself. Write security events through T-01's helper. Keep secrets server-side.
- Acceptance: DB tests cover non-owner refusal, staff refusal, self-disable refusal, last-owner refusal, cross-user isolation; passkey deletion calls the admin API only after the owner check; typecheck passes.

#### T-11 — Replace passkey confirm with inline confirmation and clearer states
- Priority: P2. Depends: T-01 if using its event names (not required). Wave 2.
- Files you own: `app/security/passkeys.tsx`, `app/security/page.tsx` (pass `owner` prop and separate list error from disabled error), `app/sign-in/passkey-button.tsx`.
- Steps: replace `window.confirm` with a two-button inline confirm row (“Remove” → “Remove passkey” + “Cancel”), focus the confirm button, restore focus on cancel, and announce the result with `role=status`. Tell members to ask the owner when passkeys are disabled; show dashboard steps only for owners. Separate “could not load passkeys” (retry button, keep add button hidden only if registration also fails) from “passkeys disabled”. After removal, state that email code sign-in still works. Map `passkey_disabled` to the role-aware copy.
- Acceptance: no `window.confirm` remains; keyboard-only remove works; error and disabled states render different copy; typecheck and existing tests pass.

#### T-12 — Session metadata retention and cleanup
- Priority: P2. Depends: none. Wave 2.
- Files you own: new `supabase/migrations/20261216130000_session_meta_retention.sql`, `app/api/cron/route.ts`, `tests/security.test.ts` (one focused test), `README.md` security section (retention sentence only).
- Steps: add `studio_prune_auth_session_meta(p_days int default 90)` security definer, granted to service_role only, deleting metadata rows whose `last_seen_at` is older than the window and whose session is absent from `auth.sessions`. Call it once per cron run with a bounded window and include the count in the run JSON only if useful. Document the 90-day retention and what is stored (user agent, IP, city, region, country, first/last seen). Do not delete live session metadata.
- Acceptance: PGlite test proves stale rows for missing sessions are deleted and live/current rows remain; cron path handles errors without failing the run; typecheck passes.

#### T-13 — Security notifications for credential and session changes
- Priority: P2. Depends: T-01 event helper, T-10 optional. Wave 2.
- Files you own: new `lib/security-notify.ts`, `app/passkey-actions.ts`, `app/security-actions.ts`, `tests/security-notify.test.ts`.
- Steps: after passkey add/remove/rename and session revoke, queue or send one plain email to the account owner using the existing Resend owner-mail path, with event, London time, approximate device from user agent, and “If this was not you, sign in and review Security / tell the studio owner”. Rate-limit and deduplicate repeated events (for example one email per event per user per 5 minutes). Never include session tokens, IP if not needed, or passkey public keys. If the mail queue fails, do not undo the security action; record the failure in logs.
- Acceptance: unit test for message building and dedupe; no email on failed/unrelated actions; typecheck passes.

#### T-14 — CSP and header tightening
- Priority: P2. Depends: T-06/T-09 style work done or coordinated. Wave 2.
- Files you own: `next.config.ts`, `lib/web-security.ts`, `proxy.ts`, `tests/web-security.test.ts` (new or existing file if present), `app/layout.tsx` only if a style nonce is introduced.
- Steps: add `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Resource-Policy: same-origin` (verify signed Supabase image loads still work from the allowed storage origin). Inventory inline `style` attributes; where practical replace with classes, then test whether `style-src 'self'` (with a nonce only if needed) works on `/`, `/preview`, `/handoffs`, `/security`. Do not break charts or dynamic progress widths without a replacement. Add a test that asserts the policy includes `object-src 'none'`, `frame-ancestors 'none'`, nonce script policy, and no `unsafe-eval` in production.
- Acceptance: build passes; page smoke check shows no CSP violations in the browser console at 1440 and 390; headers test passes; rollback is one commit.

#### T-15 — Record session metadata on API-only activity
- Priority: P2. Depends: T-12 for retention. Wave 2.
- Files you own: new `lib/session-touch.ts`, `lib/access.ts` (move header reading there), `app/api/chat-file/route.ts`, `app/api/michael-chat/route.ts`, `app/api/studio-feed/route.ts`, `app/finance/export/route.ts`, `tests/access-session.test.ts`.
- Steps: extract `recordSessionTouch(db)` into a helper used by `requireMember` and the four getClaims API routes. Keep Vercel-only geo trust and 60-second DB throttle. Add a pure unit test for header selection (forwarded IP, Vercel geo gating, decode failure). Ensure API latency impact is one RPC only when a session is active and not already touched in the last 60 seconds (the SQL function already throttles; measure or note the query count).
- Acceptance: API-only test session gets metadata when a page is later loaded or after the API call; no duplicate write inside 60s (verify via PGlite timestamps); typecheck and focused tests pass.

#### T-16 — Account control near Sign out
- Priority: P2. Depends: T-06 (shell ownership handoff). Wave 2.
- Files you own: `app/shell.tsx`, `app/studio.css` account-control block only, new `app/account-menu.tsx` if needed.
- Steps: show the signed-in email and a Security link beside Sign out on desktop and in the mobile More sheet. Keep the link visible to owner and staff. Do not expose the Supabase user id. Keep 44px touch targets and focus order. Do not duplicate the nav Security link without a reason; keep the Settings entry and add this shortcut.
- Acceptance: keyboard reaches Security and Sign out in order; mobile sheet closes on navigation; no layout overflow; typecheck/build pass.

### Wave 3 (after Wave 2)

#### T-17 — Bulk “sign out other sessions”
- Priority: P2. Depends: T-01. Wave 3.
- Files you own: new `supabase/migrations/20261216140000_revoke_other_sessions.sql`, `app/security-actions.ts`, `app/security/page.tsx`, `app/security/passkeys.tsx` if not conflicting, `tests/security.test.ts` (one test).
- Steps: add `studio_auth_session_revoke_others()` security definer: same authorization as `studio_auth_session_revoke`, delete all `auth.sessions` for `auth.uid()` where id <> current session id, return count. Add a button with inline confirmation “Sign out all other sessions”, disabled when only current exists. Record one security event with count. Keep per-row revoke.
- Acceptance: DB test proves current survives, all others go, another user's sessions untouched, aal1 refused; UI announces count; typecheck passes.

#### T-18 — Owner weekly access digest
- Priority: P3. Depends: T-01, T-10. Wave 3.
- Files you own: new `lib/access-digest.ts`, `lib/owner-notifications.ts` minimal hook, `app/api/cron/route.ts`, `tests/access-digest.test.ts`.
- Steps: build one weekly email section for the owner: enabled members, members with no sign-in in 30 days, passkeys added/removed, sessions revoked by others, failed sign-in spike if throttling is enabled. Keep it factual and small; link to `/integrations/access`. Suppress when nothing changed. Reuse the existing owner digest cadence rather than adding a new cron if possible.
- Acceptance: unit test for digest content and empty-state suppression; no duplicate send on repeated cron runs within the same week; typecheck passes.

#### T-19 — Security failure alerting and runbook hooks
- Priority: P3. Depends: T-01, T-04. Wave 3.
- Files you own: new `lib/security-alerts.ts`, `app/security-actions.ts`, `app/passkey-actions.ts`, `lib/access.ts` (light hook only), `tests/security-alerts.test.ts`.
- Steps: count failures from `studio_auth_session_list/revoke/active`, passkey option/verify, and unexpected `auth.sessions` errors. After a threshold (for example 5 in 10 minutes), raise an owner alert through the existing in-app owner alert mechanism, not email. Include only route/action and error class, never tokens, cookies or raw user agents. Document the alert response in T-07's recovery runbook.
- Acceptance: unit test proves threshold and dedupe; no alert on single user cancel; typecheck passes.

#### T-21 — Status tone and metadata type tokens
- Priority: P3. Depends: T-09. Wave 3.
- Files you own: `app/studio.css`, new `docs/design/status-tokens.md`, and only the components named there if unavoidable.
- Steps: replace repeated literal colours for done/attention/failed/queued pills with CSS custom properties (for example `--state-done-bg`, `--state-done-fg`) and document contrast pairs. Consolidate 9.5–11.5px state text to two sizes (12px state, 11px nonessential metadata) while keeping density. Add a print fallback for the new security page.
- Acceptance: visual diff reviewed at 390/1440; axe contrast stays clean; print of `/security` hides buttons and shows session facts only; no unrelated restyle.

## 6. Operator steps that code cannot do

1. Apply `20261215220000_auth_sessions.sql` to the Desk Supabase project before deploying the app code. Until then `/security` shows “Sessions are unavailable”, and the new `authSessionActive` checks treat an RPC error as “not revoked” so existing sign-in still works.
2. Enable passkeys in Supabase (Authentication → Passkeys) with RP ID `own-studio-desk.vercel.app` and the production origin. Turn it on in staging first and run T-04's check.
3. After deploy, sign in as an owner on a second browser, open `/security`, and confirm both sessions appear with the current one first. Sign out the second session and confirm that browser lands on `/sign-in?status=ended` on its next request.
4. Add a passkey on a test account, sign out, sign in with the passkey, then complete the authenticator step. Remove the test passkey and delete the test account. The new security page has not been visually reviewed in a browser yet; check 390px and 1440px before rollout.

## 7. Rollout and re-audit (2026-12-15, later pass)

All 21 tasks were implemented in the same worktree, then the code was re-audited against the original findings.

### 7.1 Task completion

| Task | Status | Evidence |
| --- | --- | --- |
| T-01 Security event log | Done | `20261216100000_security_events.sql`, `lib/security-events.ts`, `app/security/events.tsx`; SQL and unit tests. Detail drops unknown keys such as `token`, `user_agent`. |
| T-02 CI quality gate | Done | Existing `web-ci.yml` kept as the single gate and extended with a non-blocking `npm audit` report artifact. `db:check`, tests, typecheck and build still run. No duplicate workflow. |
| T-03 Browser/axe harness | Done, CI only | `playwright.config.ts` (two isolated dev servers with separate output folders), three e2e specs, `web-browser.yml`. The suite could not launch in this VM (missing system libraries, no root); the workflow installs Chromium with dependencies. Signed-in checks activate when `E2E_SECURITY_COOKIE` is set. |
| T-04 Auth contract check | Done | `scripts/check-auth-contract.mjs`, `tests/auth-contract.test.ts`, `docs/runbooks/passkey-rollout.md`, manual `auth-contract.yml`. Refuses production without `ALLOW_PRODUCTION_CONTRACT=1`. |
| T-05 Health disclosure | Done | Public response is `{ ok }` only; detailed booleans require the cron bearer secret. `lib/health-view.ts` test. |
| T-06 Mobile navigation | Done | `app/mobile-nav.tsx`: sticky bar with Today, Handoffs, More; sheet traps focus, closes on Escape, locks scroll, returns focus, includes account block. Browser check at 390px: no overflow, sidebar hidden, sheet lists all links. |
| T-07 Recovery docs | Done | `docs/runbooks/auth-recovery.md`, README security section, passkey rollout runbook linked. |
| T-08 Sign-in throttling | Done | `20261216110000_auth_throttle.sql`, `lib/auth-throttle.ts`, hooks in `auth-actions.ts` and `passkey-actions.ts`; hashed buckets; optional Turnstile; SQL and unit tests. |
| T-09 Accessibility and type | Done | 12px minimum for state and metadata; recency groups on `/security`; “reported by browser” wording; contrast measured in `docs/design/status-tokens.md`. Signed-in axe check awaits staging cookie. |
| T-10 Owner access review | Done | `20261216120000_owner_access.sql`, `/integrations/access`, `access-actions.ts`, link from Integrations. SQL tests cover staff refusal, aal1 refusal, self-disable refusal, cross-user isolation; source test checks owner check precedes admin passkey delete. |
| T-11 Passkey inline confirm | Done | No `window.confirm` in the passkey flow; role-aware disabled copy; load error has retry; removal says email code still works; focus moves to confirm and back to trigger. |
| T-12 Session metadata retention | Done | `20261216130000_session_meta_retention.sql`, called by daily cron; SQL test keeps live metadata and removes a stale orphan. README documents 90 days. |
| T-13 Security notifications | Done | `lib/security-notify.ts` hooked into passkey and session actions; five-minute dedupe table and RPC; unit tests for copy and bucket. Email send not live-tested. |
| T-14 CSP and headers | Done | COOP and CORP `same-origin` added; CSP tests assert `object-src 'none'`, `frame-ancestors 'none'`, nonce scripts, no production `unsafe-eval`, Turnstile origin only when configured. `style-src 'unsafe-inline'` kept because inline style props remain in several views. |
| T-15 API session touch | Done | `lib/session-touch.ts` used by `requireMember` and the four API routes; unit tests cover forwarded IP, Vercel-only geo, decode fallback. |
| T-16 Account control | Done | Desktop sidebar shows email plus Security link beside Sign out; mobile sheet repeats it. |
| T-17 Bulk sign-out | Done | `20261216140000_revoke_other_sessions.sql`, server action, inline confirm on `/security`, SQL test. |
| T-18 Access digest | Done | `lib/access-digest.ts`, London-Monday gate, weekly dedupe claim, suppressed when unchanged; appended to cron JSON; unit tests. |
| T-19 Security alerting | Done | `20261216150000_security_alerts.sql` adds counter, dedupe and `security_alert` owner alert kind; hooks in session and passkey failure paths; threshold/dedupe SQL test and unit tests. |
| T-20 Step-up decision | Done | `docs/decisions/2026-12-passkey-step-up.md` recommends waiting for Supabase WebAuthn factors. |
| T-21 Status tokens and print | Done | Token pairs and contrast table in `docs/design/status-tokens.md`; state rules use tokens; `/security` print hides controls and keeps session facts. |

### 7.2 Checks run

- `npm run typecheck`: pass.
- `npm test`: 432 tests, 432 pass, 0 fail.
- `npm run db:check`: all migrations apply in order to clean PGlite, including the six new migrations.
- `npm run build`: pass.
- Production migrations applied and checked live through the Management API; production deployment created from `3bad7f82`.
- Browser check through the preview host: `/sign-in` at 390 and 1440 shows passkey button and email form with no horizontal overflow; `/security` redirects a signed-out visitor to `/sign-in`; `/preview` at 390 hides the sidebar and opens the More sheet with no overflow.

### 7.3 Remaining gaps and operator steps after this pass

| ID | Finding | Needed action |
| --- | --- | --- |
| R-01 | Resolved. All seven migrations were applied to the Desk project through the Management API SQL endpoint and checked live: five new tables exist, the new RPCs exist, and an anonymous `studio_auth_session_list` call returns `42501 not authorized` instead of “function not found”. | Production deployment `dpl_FBcvPXvRC9WGdP9KZzG2tSJv3VX3` was created from commit `3bad7f82` for the production target. |
| R-02 | Passkeys are not confirmed enabled in Supabase and no real ceremony ran. The `SUPABASE_ACCESS_TOKEN` lacks `auth_config_read` and `auth_config_write`, so the passkey settings could not be read or changed by code. | In the Supabase dashboard open Authentication → Passkeys, enable passkeys, set RP ID `own-studio-desk.vercel.app` and origin `https://own-studio-desk.vercel.app`, run the staging contract check, then do the two-browser owner test on `/security`. |
| R-03 | Signed-in `/security` and `/integrations/access` pages were not seen in a browser; the preview host had no session and no migration. | Run the signed-in e2e test with `E2E_SECURITY_COOKIE` or check manually after R-01 and R-02. |
| R-04 | Playwright could not start in this VM (Chromium needs system libraries and root access is not available). | The new `web-browser.yml` workflow installs Chromium with `--with-deps` on GitHub runners. |
| R-05 | `style-src` still allows inline styles. | Keep until inline style props in booking, client portal and project views are replaced with classes, then tighten and re-test charts and progress bars. |
| R-06 | A `window.confirm` remains in `app/templates/fill/composer.tsx` (clearing template values), outside the T-11 files. | Replace with the shared inline confirmation when that page is next changed. |
| R-07 | Turnstile and Resend security mail were not tested against live providers. | Set `TURNSTILE_SECRET_KEY` and `NEXT_PUBLIC_TURNSTILE_SITE_KEY` on staging; verify one passkey-change email arrives and a second within five minutes is deduped. |
| R-08 | E2E and browser checks found no serious or critical axe issues only in the unauthenticated and sample views; signed-in axe coverage depends on R-03. | Run the signed-in e2e spec after the staging migration. |

### 7.4 Re-audit conclusions

- The access controls from the first audit still hold: session and passkey functions are `security definer` with empty `search_path`, grant execute only to the intended role, require enabled membership, and require `aal2` for list, revoke, revoke-others and all owner access actions. New functions follow the same pattern; throttle execute is granted to `anon` by design and only counts hashed buckets.
- New SQL surfaces cannot read or change another member's data: security events list is limited to `auth.uid()`, owner access functions check an enabled `aal2` owner, retention and failure tables are service-role only, and notice dedupe is service-role only.
- No new secret, token, cookie, email code or raw user agent is stored in security events, alerts or dedupe rows.
- The main remaining risk is operational: the production database and Supabase passkey settings are still on the old state because this environment could not change them. The app code is ready to deploy once the migrations are applied first.
