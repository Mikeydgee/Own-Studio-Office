# Own. Studio Desk — full-site audit and improvement report

**Audit ID:** `2026-12-30-full-site` · **Date:** 30 December 2026
**Branch:** `preview/studio-desk-redesign` · **Base:** `8973112d` → **Final HEAD:** `88dcd476`
**Contract and scoring rubric:** [contract.md](contract.md)

## 1. Outcome first

The site is **not certified 10/10**. Two audit-and-fix loops closed nearly every
code-level gap found in the first pass, and all local checks pass, but several
criteria need hosted or owner-only evidence that this workspace cannot produce
(Supabase restore drill, alert-path test, Vercel/Supabase plan and environment
scoping, signed-in browser and accessibility passes, hosted TTFB / Core Web
Vitals, owner decisions on public pricing, privacy notice, crawl policy and
records retention), and a small number of P3 polish items remain.

| Lane | First audit (`8973112d`) | Re-audit (`6b9ef9e5`) | After second round (`88dcd476`) |
| --- | --- | --- | --- |
| UI design | 5/10 | 7/10 | **7/10** (floor: unmeasured contrast / 200% zoom) |
| Journeys & functions | 7/10 | 9/10 | **9/10** (hosted journeys + browser check blocked) |
| Backend quality | 3/10 | 7/10 | **8/10** (29 owner-pending migrations/sign-off; hosted checks) |
| Security & privacy | 4/10 | 8/10 | **8/10** (hosted restore drill + alert-path test blocked) |
| Performance | 2/10 | 5/10 | **7/10** (hosted TTFB, alerting, authenticated baselines blocked) |
| Growth & advertising | 1/10 | 7/10 | **7/10** (hosted funnel evidence, owner sign-off, F27/F26 gaps) |

Areas 1–11 were re-checked locally with no functional regressions: Today 8,
Studio brief 8, Office 9, Handoffs 9, Bookings 8, Enquiries 9, Questions 8,
Follow-ups 8, Projects + client 8, Finance 8, Procurement 8. `/accounts`
(area 18) scored 8/10 locally. Areas 12–17 are covered through the six lanes
and their area notes. These are local-review scores; no area scores 10 without
a signed-in browser pass and hosted round trips.

Details: [SCORECARD.md](SCORECARD.md) · [delivery-plan.md](delivery-plan.md).

## 2. What was delivered

- **Areas 12–18** (from the previous pass, already merged at `8973112d`):
  Growth, Customers, Knowledge, Templates, own.site, Integrations and the new
  `/accounts` page, each with an area note under `web/docs/area-reviews/`.
- **Six fix branches**, each implemented in its own worktree by a scoped
  subagent, tested, then merged into `preview/studio-desk-redesign`:
  - `fix/ui` (`30c3cbe1`) — 12 px label floor across product CSS, 44 px phone
    `.text-link`, native `<dialog>` for Quick add / feed issue / document window,
    MFA focus + live announcement, passkey ARIA, social archive scroll, dialog
    heading focus, `/knowledge` no longer calls `auth.admin.listUsers`.
  - `fix/perf` (`978502da`) — `auth-shell.tsx` split out of `shell.tsx`,
    workspace CSS moved off public routes, React `cache()` for member reads,
    session touch via `after()`, `/book` overlap + Suspense streaming + 2 s
    calendar timeout, Today detail streaming, customers read folded, proxy
    matcher covers `/accounts` and auxiliary routes, font preload.
  - `fix/security` (`88961380`) — migration `20261230170000_security_session_gate.sql`
    gates `project_staff` and all account RPCs on a live Auth session; test
    harnesses seed live sessions; MFA verify/enroll throttle; failure-write
    bounds; pinned-DNS streaming photo proxy with full blocked ranges; sign-in
    email kept across verify/retry on both sign-in pages.
  - `fix/accounts` (`432746e0`) — migration `20261230174000_accounts_fixes.sql`
    (park clears client grants, dual-role members blocked from client access,
    email body control-char rejection, target-scoped owner events + anomaly
    rule E, bounded owner reads, ledger-derived client payment status); stable
    email request id + pending submit; on-demand security detail and previews;
    truncation notices; orphan Auth cleanup; published-project check before
    creating a client login; `/client/[token]`, `/client/projects/[id]` and
    `/sourcing/share/[token]` show unavailable-with-retry on read errors;
    booking cancel confirmation dialog; legacy `/preview?view=` aliases.
  - `fix/rollout` (`8ca46d9a`) — migration `20261230172000_rollout_fixes.sql`;
    F24 period date fix; accepted basis from non-void `studio_income` /
    proposal basis with net/VAT split; complete reconcile context and
    `sourceHealth`; approvals reload source and record an honest non-binding
    decision; cron deadline pass, keyset pagination, checked errors, 45 s
    deadline, distinct `rollout` worker error, ordered aftercare; F27 real
    approved evidence and `signed` closeout; F28 ledger accepted quotes and
    booking enquiry link; F16 kept off (decision recorded in area note 19).
  - `fix/growth` (`59c382be`) — migration `20261230176000_web_measurement.sql`;
    `/book` first-touch source capture, one enquiry snapshot + one Growth lead
    per booking, and hashed IP + email booking throttle before any write;
    `/book` metadata and visit details; `/answers` metadata and Book a visit
    link; public `/privacy`; `robots.ts`, `sitemap.ts` and scoped
    `X-Robots-Tag`; first-party privacy-safe `/api/events` beacon + owner
    Integrations panel + `docs/measurement.md`; no customer email in search
    URLs; growth dialog heading focus.
- **Second fix round** (`4fd5ebf7`, `88dcd476`) — migration
  `20261230178000_session_gate_policies.sql` closes the remaining inline
  membership and approved-document/template RLS gap (revoked-session token
  refused, live session still works, PGlite test); release manifest records
  all 169 candidate migrations (zero unmanifested / zero hash mismatch;
  29 owner-pending `unapplied_migration`); `/book` form keeps typed values on
  error; focused bank-holiday and closure test; remaining phone tap targets
  (growth/templates close, notice bar, follow-ups, brief actions, handoffs);
  Brief modal focuses the heading; post-build bundle budget script
  (`web/scripts/check-bundle-budget.mjs`, `postbuild` + `budget:check`).
- **Runbooks and budgets** (`6b9ef9e5`): `web/docs/runbooks/backup-restore.md`,
  `incident-response.md`, `retention.md`, `performance-and-alerting.md` and an
  index; `web/docs/crawl-policy.md`, `web/docs/measurement.md`; area note 19
  (`19-rollout-reliability.md`). Flag-aware links from `/growth` to
  `?view=content` and `?view=results` appear only when F27/F28 are visible.

### Account management (`/accounts`) — requested capabilities

Every mutation calls `requireOwner()` before any Auth admin call; staff receive
only the staff-safe directory and permissions. Emails are queue-only with an
exact preview, owner approval and one-shot request ids; nothing sends directly.

| Capability | Where / evidence |
| --- | --- |
| Add members, queue access email | `accounts/actions.ts` `addMember`, `queueAccountEmail`; `studio_owner_queue_account_email`; orphan Auth cleanup; tests in `tests/accounts.test.ts` |
| Check permissions | Role + enabled state in `studio_owner_account_list` / `studio_account_directory`; permissions dialog per member |
| Project access | `studio_owner_client_projects`; client access dialog; published-project check before creating a client login |
| Queue / resend emails | Stable request id per dialog; exact subject/body preview; one task + one outbox row; replay queues once |
| Park / unpark accounts | Ends sessions, blocks sign-in, clears client memberships; cannot park self or the last enabled owner; park-specific notice |
| Delete access completely | Typed-email confirm; removes client grants/memberships, membership and sessions; `deleted-kept` reported if Auth delete is blocked by audit links |
| Give client access | Grant/revoke per published project; unavailable state if the project list fails |
| Client links and preview | Link preview + "what the client sees" preview loaded on demand through `clientLinkPreview` / owner-only viewer admin; legacy tokens never shown |
| Urgent alerts | Owner alert bar + `queueAccountEmail` kinds include urgent; owner notices |
| Security information | Last sign-in, active sessions and location, passkey count, failed attempts aggregated by `studio_owner_access_failures` (hashes only), security events |
| Anomalies | `detectAccountAnomalies`: repeated failures, parked-account failures, unknown-email bursts, refused revoked sessions, owner changes to another member (rule E fires from real events after SP-07), new session country, repeated sign-outs |

## 3. Verification at final HEAD

- `npm run typecheck` — pass.
- `npm run db:check` — pass; all **169** migrations apply from scratch in PGlite.
- `npm test` — **993 tests, 993 pass** on `88dcd476` (full log `/tmp/test3.log`).
  The previously failing date-dependent reschedule test is fixed and passes on
  any date; new tests cover session gate, MFA throttle, photo proxy, booking
  source/throttle, measurement, rollout fixes, accounts, UI/accessibility
  static guards, performance boundaries, holiday/closure slots, release
  readiness and more.
- `npm run build` — exit 0 on `88dcd476`; `postbuild` bundle budget passes
  (public routes 187–189 KB gzip-9 against a 200 KB budget, `/accounts`
  243 KB against 400 KB).
- `node ops/verify-release.mjs --json` — 0 `unmanifested_migration`,
  0 `migration_hash_mismatch`; **29 `unapplied_migration`** remain for owner
  apply/waiver and promotion sign-off.
- Focused re-audit test runs: UI 26/26; security/MFA/proxy 7/7; growth 20/20;
  areas 1–6 113/113; areas 7–11 129 pure + 12 PGlite; second-round 26/26.
- Re-audit reports: [lanes/](lanes/) (first pass), [reaudit/](reaudit/) (six
  lane re-audits, second-round verification, areas 1–6 and 7–11 re-checks).

## 4. How the work was organised (and the honest limitation)

The orchestrator (lead) owned the merged branch, the audit contract, merges and
final checks. Work was split into disjoint worktrees and branches with one
writer per file: seven area subagents and then six fix subagents, each with a
written scope. A second group of independent read-only auditors (six lanes,
second-round verifier, two area re-checkers) then checked the merged result and
wrote its findings; the lead fixed or logged each finding.

**Limitation:** the available subagent tool (`freebuff-projects-subagent`)
cannot itself spawn subagents. True four-level nesting (an agent managing its
own sub-agents, each monitored by the level above) was therefore not possible.
The structure actually used has two agent layers plus the lead: orchestrator →
scoped implementers → independent auditors/verifiers. The user's monitoring
intent is met by the independent read-only re-audits, not by nested agents.

## 5. Blocked and owner-only actions

See [delivery-plan.md](delivery-plan.md) for the full list with steps. The
main ones:

1. Run and record a hosted Supabase backup/PITR restore drill and the synthetic
   alert-path / uptime-monitor test; decide the `studio_security_events`
   retention window.
2. Confirm Vercel commercial plan, function region, scheduler (pg_cron every
   12 minutes), uptime monitor on `/api/health`, branch protection /
   Deployment Checks, and that Production secrets exist only in Production
   (revoke any preview-exposed credential).
3. Apply or waive the 29 candidate migrations on the target Supabase project,
   re-run release verification, and sign off the release manifest.
4. Run signed-in browser / keyboard / screen-reader / 320–1440 px passes and
   measure hosted TTFB and Core Web Vitals against the documented budgets.
5. Owner sign-off on public pricing/service wording, the privacy notice and
   measurement approach, crawl policy, and enabling F26 aftercare only after
   its gated checks.
6. Remaining P3 code polish (see delivery-plan): F27 before/after and visual
   review evidence, `/integrations` read fan-out, Server-Timing spans,
   response-alert ordering window, passkey failure recording, fail-open
   throttle trade-off, explicit consent vs aggregate opt-out for measurement,
   and bundle-budget coverage for public token routes.

## 6. Commits on `preview/studio-desk-redesign`

`20c2432b` date-independent fixture + audit lanes · `30c3cbe1` UI · `978502da`
perf · `88961380` security · `432746e0` accounts · `8ca46d9a` rollout ·
`59c382be` growth ·
`ab35349d`, `d1cd63e9`, `cce97f94`, `dbb98d58`, `215b7479`, `1f2ab752` merges ·
`6b9ef9e5` runbooks · `4fd5ebf7` second-round fixes · `88dcd476` phone targets.
