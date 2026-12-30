# Area re-check — areas 7–11 and account management spot-check

**Audit:** `2026-12-30-full-site` · **Target:** `preview/studio-desk-redesign` at `4fd5ebf7` (after the six fix merges and the second-round commit)
**Auditor:** independent read-only area subagent
**Mode:** source and test review. No browser, no hosted Supabase/Vercel session, no real email/calendar/worker call, no app code changed (only this file written).

## 1. Scope and checks run

- Read `web/docs/area-reviews/README.md`, notes `07-questions.md` … `11-procurement.md` and the follow-up sections of `12-growth.md` … `19-rollout-reliability.md`.
- Read the current files for areas 7–11 and `/accounts`, plus the merged files that touch them: `lib/client-portal.ts`, `lib/rollout/accepted-basis.ts`, `lib/rollout/reconcile-store.ts`, `app/finance/rollout-*`, `app/sourcing/scoped-read.ts`, `app/follow-ups/page.tsx|actions.ts|view.tsx`, `app/accounts/page.tsx|view.tsx|actions.ts`, `proxy.ts`.
- Ran focused tests on `4fd5ebf7`:
  - Pure suites (129 tests, **129 pass**): `questions`, `followups`, `followup-sync`, `projects`, `client-portal`, `finance`, `sourcing`, `accounts`, `daybook-nav`, `ui-accessibility`.
  - PGlite suites (12 tests, **12 pass**): `sourcing-guard` (1), `finance-receipt` (1), `accounts-db` (10 — includes parking/clears client grants, email idempotency, control characters, target-scoped events, ledger payment).
- Relled on the lead's runs for this tree: `npm run typecheck` (pass), `npm run db:check` (169 migrations apply), session-gate DB tests + booking/release tests (26 pass), full suite 991/991 at `6b9ef9e5`, production build exit 0.
- **Not run:** browser click-through, axe/screen-reader, 320/390/768/1440 px measurements, hosted signed-in sessions, real Auth admin calls, worker/Resend delivery, flags-enabled F15/F17/F18/F22/F24 views.

## 2. Regression scan after the six merges and second round

| Change | Effect on areas 7–11 / accounts | Verdict |
| --- | --- | --- |
| `AuthShell` split (`app/auth-shell.tsx`) | `/client/[token]`, `/client/projects/[id]`, `/sourcing/share/[token]`, `/booking/[token]` import `auth-shell`; `/answers` uses the root layout with `WebMeasure` only; no workspace client modules imported. | No regression. |
| 12 px label floor and 44 px phone targets | Product CSS raised to ≥ 12 px; `.text-link` and the new phone rules cover follow-up snooze/close, notice bar and `button.quiet`. `ui-accessibility` tests pass. | No regression found in source. |
| RLS live-session gate (`20261230170000`, `20261230174000`, `20261230178000`) | `studio_private.project_staff` and all owner RPCs require `studio_auth_session_active()`; `studio_members_self` now requires a live session, which also closes policies that check membership inline; approved documents/templates require `project_staff(false)`. `accounts-db`, `sourcing-guard`, `finance-receipt` and `session-gate-db` pass. | Gate holds; hosted PostgREST not probed. |
| Client read errors show unavailable with retry | `/client/[token]/page.tsx:37-55` (`portalOutcome`), `/client/projects/[id]/page.tsx:87-106`, `/sourcing/share/[token]/page.tsx:30-50`, `/booking/[token]/page.tsx:45`; invalid/expired links still `notFound()`. | Fixed. |
| Ledger-derived client payment label | `studio_private.portal_payment_status` + `studio_client_portal` (`20261230174000_accounts_fixes.sql:280-336`), `studio_project_client_payment` RPC used by the project preview (`app/projects/[id]/page.tsx:255-265`) and the accounts link preview (`app/accounts/page.tsx:186-211`); manual field relabelled “Internal note” (`app/projects/portal-forms.tsx:77-85`). | Fixed. |
| F24 period + accepted basis + F27/F28 loaders | `reconcilePeriodDate` normalises `YYYY-MM` → `YYYY-MM-01` (`lib/rollout/reconcile-store.ts:4-6`); accepted fees/quotes come from non-void `studio_income.accepted_quote_id` and `studio_proposal_basis` (`lib/rollout/accepted-basis.ts`); close view marks incomplete evidence provisional (`app/finance/rollout-views.tsx:268`). Rollout pages are owner + flag gated (`app/finance/rollout-page.tsx:31-48`, `app/sourcing/rollout-page.tsx:18-37`). | Fixed in code; flags off, not live-exercised. |
| Second round (`4fd5ebf7`) | Booking echo, holiday/closure test, phone button targets, brief focus, bundle budget, manifest (169 candidate migrations; `verify-release` reports 29 owner-pending `unapplied_migration`, zero unmanifested/hash mismatch), inline-policy session gate. | No area 7–11 regression found. |

## 3. Per-area verdicts

### Area 7 — Questions (`/questions`, `/answers`) — local score **8/10**

**Matches the note:** `/questions` is owner-only on the server (`app/questions/page.tsx:17-18`; every exported action goes through `context()` → `requireMember()` + owner redirect, `app/questions/actions.ts:28-37`, used at lines 50, 96, 114, 161). Review, answered and add dialogs exist (`review-dialog.tsx`, `answered-dialog.tsx`, `add-dialog.tsx`, `dialog-shell.tsx`); the review dialog keeps typed state (`useState`, `useActionState`) and shows provenance/privacy/email preview; `?question=` and `?add=1` URL state remain. Public `/answers` projects only public fields, carries metadata from `publicPageMetadata('answers')`, shows an unavailable state, a `/book` link and the privacy-safe beacon (`app/answers/page.tsx:1-30`). `tests/questions.test.ts` 15/15 pass.

**Below 10:** live Supabase reads/writes, RLS and queued-email delivery were not exercised; no browser keyboard/focus/history or 390 px pass; no screen-reader/axe pass.

### Area 8 — Follow-ups (`/follow-ups`) — local score **8/10**

**Matches the note:** owner boundary is enforced by `getFollowupRepository()` (`lib/followup-data.ts:356-360`; called before any rollout reads in `app/follow-ups/page.tsx:17` and by every action). Cards show Next step/Automatically and origin details (`app/follow-ups/view.tsx:160-161, 363, 385-386`); dialogs and URL state remain; the composer refuses when email is not configured and keeps values (`app/follow-ups/actions.ts:57-100`); unavailable state is distinct from empty (`view.tsx:611-618`). `followups` (14) and `followup-sync` tests pass.

**Residual (minor, rollout-gated):** the F03/F26 panel reads added on the page ignore errors — `obligationsResult`, `aftercareResult`, `referralsResult` are passed as `data ?? []` (`app/follow-ups/page.tsx:21-35`), so a failed read shows “No open response obligations”/empty aftercare instead of unavailable (`view.tsx:558-564`). Only visible when F03/F26 are enabled; the core follow-up board is unaffected.

**Below 10:** the residual above; hosted owner action/RPC/revalidation and email-queue paths not exercised; no browser pass (dialog focus, Back/forward, narrow widths).

### Area 9 — Projects, client links and named viewer — local score **8/10**

**Matches the note:** project page loads member context, passes owner flag, and keeps owner-only actions gated server-side (answer question `app/projects/actions.ts:181`, decision outcome `:451`, payment `app/projects/portal-actions.ts:69`, drawing void `app/projects/actions.ts:362`, sign-off/portal link manager). The client-safe preview uses only client-designated fields and the ledger payment RPC (`app/projects/[id]/page.tsx:255-266`); staff see an owner-only finance explanation (`:322-327`). `/client/[token]` shows unavailable-with-retry on RPC errors and the ledger-derived payment label (`app/client/[token]/page.tsx:53-55, 158`); `/client/projects/[id]` shows the same unavailable state and per-panel unavailable notices (`:87-106, 161-202`); the booking manage page uses the native cancel dialog (`app/booking/[token]/page.tsx:11, 118`); `/accounts` reuses `clientLinkPreview` for link previews (`app/accounts/page.tsx:199`). `projects` (11) and `client-portal` (9) tests pass.

**Residual (minor):** `studio_project_workflow_sync` RPC result is not checked before the viewer read (`app/client/projects/[id]/page.tsx:103`) — known UI-22; the viewer still loads from verified RPC data, so there is no false all-clear.

**Below 10:** the residual above; hosted viewer/client-link round trips (expiry, revoke, workflow sync, Google Calendar) not exercised; no browser pass on dialogs, copy fallback or narrow layout.

### Area 10 — Finance (`/finance`, owner Expenses/ledger, rollout views) — local score **8/10**

**Matches the note:** the main page loads member context and gates every owner block (`app/finance/page.tsx:27, 75, 107-119`); owner-only actions enforce `owner` server-side (`app/finance/actions.ts:116-198`); receipt links use the submitter/owner RPC with PGlite proof (`finance-receipt.test.ts` passes). The CSV route re-checks claims, live session, enabled owner and RLS page reads (`app/finance/export/route.ts:8-35`). Rollout views are feature- and owner-gated (`app/finance/rollout-page.tsx:24-48`; export route `app/finance/rollout-export/route.ts:10-16`), show incomplete/provisional evidence (`app/finance/rollout-views.tsx:268`), and use the ledger accepted basis and normalised period (`lib/rollout/accepted-basis.ts`, `lib/rollout/reconcile-store.ts:4-6`). `finance.test.ts` 15/15 pass.

**Residual (minor, from backend re-audit):** some finance action read errors are still ignored and some loader `unavailable` lists are incomplete; F24 invoice VAT uses the latest rather than the accepted basis version in one path. F15/F21/F22/F24 flags are off, so those views were not exercised live.

**Below 10:** residuals above; hosted ledger, CSV download, RLS reads and browser dialog pass not run.

### Area 11 — Procurement (`/sourcing`, share board, project focus) — local score **8/10**

**Matches the note:** `/sourcing` requires a member; project-scoped reads resolve one authorised project and distinguish `missing` vs `unavailable` (`app/sourcing/scoped-read.ts:48-60`; `app/sourcing/page.tsx:31-62`); the unscoped path tracks errors per source (`page.tsx:88-99`). Voiding and share-link management are owner-only on the server (`app/sourcing/actions.ts:366-397`), and staff never receive share links (`page.tsx:78`). `/sourcing/share/[token]` shows a temporary-unavailable board on RPC error and keeps 404 for invalid tokens (`app/sourcing/share/[token]/page.tsx:30-50`). The order/decision guard trigger holds in PGlite (`sourcing-guard.test.ts`), and `sourcing.test.ts` 19/19 pass. Rollout views are feature/owner gated (`app/sourcing/rollout-page.tsx:18-37`).

**Residual (minor):** the unscoped board still reads at most 500 items and 1 000 decisions with no truncation marker (`app/sourcing/page.tsx:69-75`); scoped project reads paginate and flag limits instead.

**Below 10:** residual above; real product URL fetch, add/edit/order/deliver/install/void actions, share create/replace/revoke and a browser pass on dialogs/clipboard were not exercised (hosted only).

## 4. `/accounts` capability spot-check (area 18) — local score **8/10**

All 11 exported server actions call `requireOwner()` (11/11; helper `app/accounts/actions.ts:29-31`). Staff get only the staff-safe directory and the `permissions` panel (`app/accounts/page.tsx:81-96`); every owner data prop is `null` for staff.

| Requested capability | Present? | Evidence |
| --- | --- | --- |
| Add other members | Yes | `addMember` (`app/accounts/actions.ts:80-119`): validates email/role, creates Auth user, inserts member, cleans up the Auth user if the insert fails. Owner-only. |
| Check permissions | Yes | `accountPermissions`/`permissionSummary` in `lib/accounts.ts`; permissions panel available to owner and staff (`page.tsx:73`, staff-safe). |
| Project access | Yes | Per-member studio project count from `studio_owner_account_list` (`app/accounts/view.tsx:329`) and client project access rows (`view.tsx:374-399`). |
| Resend emails | Yes | `sendAccountEmail` (`actions.ts:157-166`); the button switches label to “Resend access email” once a sign-in exists (`view.tsx:338`). Queue-only into one review task + one outbox row with a stable per-dialog request UUID (`accountRequestId`), never direct send. |
| Park accounts | Yes | `parkAccount`/`unparkAccount` (`actions.ts:192-219`) require a reason, refuse self, end sessions, clear client grants, and record target-scoped events; PGlite proven (`accounts-db` tests 1, 7). |
| Delete access completely | Yes | `deleteAccount` (`actions.ts:221-258`) requires typing the email, calls `studio_owner_remove_member` (memberships, sessions, client grants), removes passkeys and tries Auth delete; reports `deleted-kept` honestly when the identity remains. PGlite proven. |
| Give client access | Yes | `grantClientAccess` (`actions.ts:273-315`) validates the project is published via `studio_owner_client_projects` **before** creating any Auth user, then grants and records an event. `revokeClientAccess` too. |
| See client links and preview | Yes | Legacy links listed with state/expiry/next step (`view.tsx:408-435`); on-demand preview built with `clientLinkPreview` from client-safe fields plus the ledger payment RPC (`page.tsx:186-211`, truncation notice at `view.tsx:698`); named viewer preview via owner-only `studio_client_viewer_admin` (`page.tsx:216-252`). Links beyond the first 40 show an honest “outside this list” message (`view.tsx:688-690`). |
| Fire off urgent alerts | Yes | `sendUrgentAlert` (`actions.ts:168-177`), exact preview/subject/body, queue-only with request id; owner-initiated events stored against the target with the owner as actor. |
| Account security information | Yes | `memberDetail` loads sessions + passkey count only for the open `account-security` panel (`page.tsx:236-260`), owner-only; per-member “Sessions & passkeys” dialog (`view.tsx:335`). |
| Last login time | Yes | `last_sign_in_at` from `studio_owner_account_list`, formatted Europe/London, “Never recorded” fallback (`view.tsx:327`). |
| Repeated failed attempts | Yes | Hashed-only `studio_access_failures`; 7-day summary, 14-day per-member totals and a failures list (`view.tsx:270, 330`; `page.tsx:99-127`), capped with truncation marker. |
| Anomalies / breaches | Yes | Seven deterministic rules in `detectAccountAnomalies`: 5+ failures/10 min, failure on parked account, 3+ unknown-email attempts, refused revoked session, security change by another account, new session country, 3+ sign-outs/24 h (`lib/accounts.ts`; rendered `view.tsx:440-462`). Rule E now fires from real owner actions (PGlite test). |

**Below 10:** no live Auth admin round trip (create/list/delete user, list/delete passkeys, delete identity), no real worker/Resend delivery of queued account emails, no browser/MFA/keyboard/layout pass for the dialogs or 390 px; `accounts-db` tests cover RPCs only. Passkey count and detailed sessions are loaded on demand (deliberate).

## 5. Scores

| Area | Local score | Main limiters |
| --- | --- | --- |
| 7 Questions | 8/10 | Hosted writes/RLS/email send and browser/a11y checks unverified. |
| 8 Follow-ups | 8/10 | Rollout F03/F26 reads ignore errors (minor); hosted/browser checks unverified. |
| 9 Projects + client | 8/10 | `studio_project_workflow_sync` error unchecked (minor); hosted/browser checks unverified. |
| 10 Finance | 8/10 | Rollout flags off; minor action read-error/loader gaps; hosted/browser checks unverified. |
| 11 Procurement | 8/10 | Unscoped 500-item cap has no truncation marker (minor); hosted actions/browser checks unverified. |
| 18 Accounts (spot-check) | 8/10 | Hosted Auth admin/worker round trips and browser/MFA checks unverified. |

**No P1 or functional regression was found in areas 7–11 or `/accounts` after the six fix merges and the second-round commit.** The remaining gaps are the three minor residuals above plus the hosted/browser checks that this workspace cannot run.
