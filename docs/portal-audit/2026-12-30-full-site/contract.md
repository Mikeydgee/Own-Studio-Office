# Audit contract — Own. Studio Desk full-site re-audit (2026-12-30)

**Audit ID:** `2026-12-30-full-site`
**Date:** 30 December 2026
**Audit lead:** Buffy (Freebuff) using `portal-audit-lead` with six independent lane workers:
`portal-ui-design`, `portal-journeys-functions`, `portal-backend-quality`,
`portal-security-privacy`, `portal-performance`, `portal-growth-advertising`.
**Mode:** Local source review, local synthetic checks and test runs. No production mutation, deploy,
migration on a hosted project, real email, spend, customer contact or offensive testing.
**Target:** repository `Mikeydgee/Own-Studio-Office`, workspace
`/workspace/chats/5204dbabd04ab6d43ebe2a38`, branch `preview/studio-desk-redesign`, base commit
`d929dc8d` with area work merged through `8973112d` (areas 12–17 and account management).
**Companion files:** `REPORT.md`, `SCORECARD.md`, `delivery-plan.md`, `lanes/*.md`.

## 1. Product surface

Next.js 16 App Router app in `web/` backed by Supabase (Postgres, RLS, security-definer RPCs).
Areas: Today (`/`), Studio brief (`/brief`), Office (`/office`), Handoffs (`/handoffs`), Bookings
(`/bookings`, public `/book`, `/booking/[token]`), Enquiries (`/enquiries`), Questions (`/questions`,
public `/answers`), Follow-ups (`/follow-ups`), Projects (`/projects`, `/projects/[id]`,
`/projects/decisions`, named client viewer `/client/projects/[id]`, legacy token `/client/[token]`),
Finance (`/finance`), Procurement (`/sourcing`, public share `/sourcing/share/[token]`), Growth
(`/growth`), Customers (`/customers`), Knowledge (`/knowledge`), Templates (`/templates`,
`/templates/fill/[key]`), own.site (`/own.site`), Integrations (`/integrations`,
`/integrations/access`), Accounts (`/accounts`, new), Security (`/security`), plus support routes
(`/search`, `/work`, `/approvals`, `/ask`, `/team`, `/studio`, `/notifications`, `/preview` sample).

## 2. Roles and trust boundaries

- Anonymous visitor: `/sign-in`, `/client/sign-in`, `/book`, public `/answers`, capability pages
  `/booking/[token]`, `/client/[token]`, `/sourcing/share/[token]`, `/api/health`, `/api/v1/*`.
- Named client: signed-in client account with granted project memberships only.
- Staff (`studio_members.role = 'staff'`, enabled, aal2): workspace, projects, bookings, enquiries,
  procurement, knowledge (view), templates (view), expenses (own rows only), account directory
  (read-only); no Finance ledger, no outbound email approval, no owner settings.
- Owner (`studio_members.role = 'owner'`, enabled, aal2): all areas, Finance, approvals and sending,
  Integrations, own.site, account management, security review.
- Service/worker: cron and approved-mail worker using the service role, queue leases, idempotency.

## 3. Approved methods and evidence rules

- Source reads, existing unit/PGlite tests, typecheck, `db:check`, production build, and the local
  demo `/preview` server (sample fixtures only).
- Evidence status: **verified** (ran or read exact evidence), **likely** (inference), **not tested**,
  or **blocked**. Never present a code inference as a live failure.
- Severity: P0 severe loss/exposure/stop; P1 core journey blocked or materially wrong; P2 meaningful
  friction or recurring cost; P3 polish.
- Each lane file records per-criterion scores (0–10) with one-line evidence and the findings that
  keep any criterion below 10.

## 4. Scoring rubric (all six lanes)

A lane is **10/10 only when every one of its ten criteria is 10/10 with cited evidence**.

| Lane | Criteria (each 0–10) |
| --- | --- |
| UI design | 1 tokens/visual consistency; 2 responsive layout 320/390/768/1440 and no horizontal overflow; 3 keyboard access, focus order, focus trap and restore in dialogs; 4 accessible names/landmarks/headings/form labels/errors; 5 contrast, zoom/reflow, reduced motion; 6 loading/empty/error/disabled/success/unavailable states with no false clear; 7 destructive confirmations and state clarity; 8 owner/staff/client role separation with no leaked controls; 9 touch targets (≥44 px phone links/buttons) and typography floors (≥12 px meaningful labels); 10 mobile tables/cards and no hidden data |
| Journeys & functions | 1 discovery→booking→confirm; 2 enquiry→quote→project; 3 project decision→outcome→client view; 4 client links/named viewer privacy and expiry; 5 finance receipt→invoice→paid→CSV; 6 procurement decision→order→delivery; 7 follow-up/customer reply queue path; 8 question→approved public answer; 9 account management add/park/delete/client access/queue email; 10 permissions, role denial and recovery/retry on every journey |
| Backend quality | 1 entry-point contracts and validation; 2 ownership/RLS/security-definer discipline; 3 money (pence/GBP/VAT), dates and Europe/London correctness; 4 idempotency, leases, retries, queue integrity; 5 explicit errors and no silent or false success; 6 migrations apply cleanly from scratch and preserve history; 7 test coverage of changed behaviour; 8 cron/background reliability and pagination; 9 integrations/environment separation and failure handling; 10 documented operations, rollback and release record |
| Security & privacy | 1 authentication and live-session gate; 2 MFA/passkey and step-up; 3 throttles and abuse limits on sign-in, MFA, booking and public forms; 4 RLS and tenant/record scoping across roles; 5 service-role use is owner-checked and least-privilege; 6 secret storage, write-only forms, logs free of secrets/PII; 7 input/output handling, XSS and SSRF protections; 8 capability-link and client-data privacy; 9 audit events, failed-attempt recording and anomaly detection; 10 backup/restore, retention and incident runbooks demonstrably usable |
| Performance | 1 public page TTFB/server render path; 2 client JS/CSS payload and caching per route; 3 query count, fan-out and parallel reads; 4 streaming/Suspense/timeouts for slow dependencies; 5 cron/background bulk work and time budget; 6 images/fonts/assets; 7 measured budgets for public and signed-in pages; 8 privacy-safe telemetry/RUM and alerts; 9 no private-data caching across roles; 10 regressions covered by build/tests |
| Growth & advertising | 1 proposition, service mix and CTA clarity; 2 `/book` landing metadata, visit details, privacy link and canonical/OG decision; 3 first-touch source/UTM capture without PII in URLs; 4 booking→Growth lead linkage and attribution; 5 privacy-safe funnel measurement with consent and no private data; 6 service/pricing clarity and quote-to-win evidence; 7 proof/claims consistency and approved content; 8 search/indexability decision (private routes noindex, public decision documented); 9 aftercare→feedback→referral loop; 10 ranked experiment shortlist with metrics, guardrails, stop rules and capacity checks |

## 5. Exclusions and access gaps (marked blocked, not hidden)

- No hosted production signed-in session or customer data in this workspace.
- Vercel/GitHub project settings, Deployment Checks, branch protection and hosted Actions billing are
  owner-only and not readable here.
- No Resend/Google/Mem0/Vercel connectors, so real sends, calendar writes and provider status codes
  are not exercised; tests use stubs/fixtures.
- Google Calendar event lifecycle and live enquiry ingestion remain unverified locally.
- F01–F28 rollout flags remain `off`; defects in gated paths are code/rollout-readiness findings.
