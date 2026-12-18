# Delivery Plan — Own. Studio Desk Production Live Audit (`2026-12-17-production-live`)

**Target:** production branch `own/followup-release` at `c70c672d7a9370552bdbe322eb56cd17739a59dc`; deployed/promoted revision `b22f525b0d5ca2f8ff93e8cbc3f8e708d0b93d0c`; live deployment `dpl_AErMZYjzKkTKZj7bkdnr4xYGQDUg`.  
**Production URL:** https://own-studio-desk.vercel.app/  
**Report:** [REPORT.md](REPORT.md) · **Contract:** [contract.md](contract.md) · **Live verification:** [live-verification.md](live-verification.md)  
**Mode:** Plan only. No migration, deploy, promotion, email, spend, customer contact or code fix was made by this audit.

**How to use:** Work top to bottom. Each item has an owner, effort, dependency and acceptance check. Do not mark an item done until its acceptance check passes in the stated environment. Production data, env, permissions, deployment, flags or money changes need explicit owner approval first. Keep F01–F28 `off` until each affected feature has its P1/P2 blockers fixed and staging checks pass.

---

## 0. Release gate status

| Done | Gate | Status on 2026-12-17 | Evidence |
| --- | --- | --- | --- |
| [x] | A — Production migrations | **Complete** | Read-only production history shows all 137 Studio Desk migrations, including the eight `20261219000000`–`20261219070000_rollout_*` migrations; manifest records 137/137 applied hashes, 0 waived |
| [x] | B — Independent sign-off | **Complete** | `signOff.status: approved`; reviewer Mike Grant (not release lead John); `approvedAt: 2026-12-17T19:56:10Z` |
| [x] | C — Promotion and live record | **Complete** | `promotionHold: false`; fresh `b22f525b` build promoted as `dpl_AEr…`; alias resolves to it; manifest `commit`/`liveSha` and deployment records aligned; release-record-only commit `c70c672d` pushed to `own/followup-release` without a new deployment |
| [ ] | D — Deployment enforcement | **Open** | Vercel Deployment Checks for `dpl_AEr…` are empty (`checks: []`); prior Vercel `productionBranch: main` was not re-read/changed; GitHub branch rules/required checks unverified; GitHub Actions billing lock blocks hosted runs |
| [ ] | E — Rollout enablement and hosted validation | **Open** | All F01–F28 flags remain `off`; no authenticated hosted session, runtime logs, analytics export or visual/assistive review; four P1 rollout defects remain before any affected flag can leave `off` |

**Do not turn on any rollout flag until Gate D is addressed and the relevant P1 items below pass their acceptance checks with explicit owner approval.** No open release blocker remains for the currently promoted build with all flags `off`.

---

## 1. Fix now — before enabling any rollout flag or the next promotion

| Done | ID | Finding | Owner | Effort | Dependencies / approval | Action | Acceptance check |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [ ] | REL-02 | P2 residual — Vercel/GitHub deployment enforcement gap | Repo/Vercel/GitHub admin | S/M | Admin rights; Actions billing | Configure Vercel Deployment Checks/required checks and GitHub branch rulesets; clear Actions billing lock; document manual promotion path | A failed release gate or browser check blocks production promotion; a direct deploy cannot bypass required checks; hosted CI/browser runs available |
| [ ] | REL-03 | P2 — Vercel production branch metadata unverified (prior `main`) | Owner + Vercel admin | S | Vercel project settings | Verify/set Vercel production branch to `own/followup-release`; record the setting in manifest/runbook | Vercel project `productionBranch` equals `own/followup-release`; alias resolves to promoted READY/PROMOTED deployment; manifest matches |
| [ ] | MNY-01 | P1 — accepted fees never reach F15 margin or F28 attribution (latent: F15/F28 `off`) | Owner/backend | M | Owner confirms accepted-fee definition | Replace impossible `accepted`/`won` quote-status filters with shared mapping from non-void `studio_income.accepted_quote_id`/`accepted_on` and/or accepted proposal basis; add loader tests | Fixture accepted quote shows non-zero net fee in `/finance?view=margin` and `/growth?view=results`; regression test fails old loader and passes new loader |
| [ ] | MNY-02 | P2 — F15 treats gross quote total as net revenue (latent: F15 `off`) | Owner/finance + backend | S/M | Owner confirms VAT treatment | Read net + VAT from `studio_proposal_basis` or add explicit VAT fields; convert gross to net before `forecastMargin`; add VAT-inclusive loader test | £1,200 gross at 20% VAT yields £1,000 revenue and correct margin; quote and proposal agree; snapshot stores net |
| [ ] | MNY-03 | P1 — F24 month-end close fails on `YYYY-MM` (latent: F24 `off`) | Backend | S | Normal deploy gate | Normalize `${period}-01` for date lookup/insert (or store month as text); check lookup error; add PGlite-backed action test | Submitting `2026-12` creates `studio_reconciliation_run` and exceptions, redirects `notice=reconciled`; repeat is idempotent; test passes |
| [ ] | WFL-01 | P1 — F06 approvals record only; source unchanged; stale source accepted (latent: F06 `off`) | Backend + owner | M | Owner confirms approval semantics | Implement transactional source-specific transitions keyed by `subject_ref` + revision (release/queue email, update task/document/variation/sourcing status); reload source and reject stale confirmation; expose staff prepare; if record-only is intended, relabel as non-binding note | Approving a task or email draft advances source and removes it from pending; editing source invalidates old confirmation; replay returns same receipt |
| [ ] | WFL-02 | P1 — F03 response deadlines never advance on cron (latent: F03 `off`) | Backend | M | Normal deploy gate | Add cron pass reading open/acknowledged obligations, re-run `upsertResponse` with current time/existing row, persist state/notifications, queue one alert per threshold; optionally show overdue at read time | Frozen-clock test: open past-due obligation becomes `breached` on next cron; one alert per threshold; `/follow-ups` shows breached without opening enquiry |
| [ ] | WFL-03 | P2 — `/book` offers Christmas Day and Boxing Day substitute slots | Frontend/backend + owner | S | Owner confirms closure dates | Use England & Wales holiday calendar in `bookingSlots`, `slotIsAllowed`, API availability and client booking page; allow configured owner exceptions | With `now = 2026-12-17`, no 2026-12-25 or 2026-12-28 slots in `bookingSlots`, `/book` HTML or `/booking/[token]`; focused test covers holidays |
| [ ] | WFL-04 | P2 — F16 variation impact unwired; mitigated while F16 `off` | Product + backend/frontend | M/L | Owner decision: wire or retire | Decide: keep `STUDIO_F16_MODE` off and document as unreleased, or add owner/staff project action/panel applying accepted variation once, writing `studio_variation_impact`, feeding F15 margin | Either F16 off/absent everywhere, or variation apply persists once, replay is idempotent and margin reflects it; route/action tests pass |
| [ ] | OPS-02 | P2 — rollout cron swallows errors and mislabels failures as `followups` | Backend | S/M | Normal deploy gate | Check every `{data, error}`, throw/return structured failure, add distinct `rollout` WorkerError label, record counts/errors, add injected-error tests | Injected error yields `ok:false`, `failures` includes `rollout`, `studio_runs.last_error` records it; missing rollout table makes cron 500/503 |
| [ ] | SEC-01 | P2 — preview shares production Supabase/Resend/mailbox credentials | Owner/DevOps | S/M | Approval to change Vercel env targets and rotate exposed keys | Scope production Supabase URL/secret and live Resend key to Production only; set preview to staging/test or remove preview secrets/disable preview deploys; rotate any exposed key; update README env matrix | Vercel env listing shows production creds Production-only; preview smoke uses staging or fails closed; README env matrix matches |
| [ ] | SEC-03 | P2 — MFA verification has no app-level throttle | Backend/security | S | Normal deploy gate | Add hashed `mfaVerify`/`mfaEnroll` throttle buckets keyed by user + IP before provider calls; optional Turnstile; generic error and failure recording; document provider limits | Repeated failed `verifyFactor` calls hit throttle before provider; valid code under limit succeeds; buckets contain no raw user/IP |

---

## 2. Next release — target 2–4 weeks

| Done | ID | Finding | Owner | Action | Acceptance check |
| --- | --- | --- | --- | --- | --- |
| [ ] | MNY-04 | F24 reconciliation loader omits accepted quotes, balances, ledger movements and source health | Backend | Load complete context and health flags; pass to `reconcileMonth`; add loader/PGlite tests | Fixture accepted quote without invoice flags `quote_missing_invoice`; failed source makes run provisional; tests cover each error |
| [ ] | MNY-05 | Capability portal payment label can contradict ledger viewer | Owner/backend | Derive from ledger or show dated manual note with source reference; align quote wording; add projection test | Full payment shows settled/paid and zero outstanding in both client views; manual field cannot contradict or is clearly dated note |
| [ ] | OPS-01 | Cron pagination/seeding stops at first page and resets cursor | Backend | Keyset pagination loop; deterministic anti-join/cursor seeding; persist cursor only on success | 250-row fixture processed once; cap-exceeding fixtures create all eligible rows |
| [ ] | OPS-03 | Rollout loaders hide failed/truncated reads as empty/all-clear | Backend/frontend | Shared `{data,error}` helper; unavailable/incomplete states; paginate or flag cap overflow; loader error tests | Query error/truncation shows unavailable/incomplete; true empty still shows when tables present and empty |
| [ ] | OPS-04 | Missing web backup/restore, retention and incident runbooks | Owner/operations | Document RPO/RTO, Supabase backup/PITR restore drill, Vercel rollback/flag-off steps, incident owner/escalation, per-table retention; test alert path | Dated staging restore drill passes; runbooks name owner/window/last test; synthetic security alert follows path |
| [ ] | OPS-05 | Vercel Hobby/commercial-use plan and scheduler risk | Owner/Vercel | Move to commercial plan or sign risk exception; configure uptime monitor on `/api/health`; document cadence/region latency | Commercial plan or signed exception; monitor test alert within 15 min; cadence doc merged |
| [ ] | SEC-02 | Shared RLS gate omits active-session check; app fails open on RPC error | Security/backend | Add `studio_auth_session_active()` to shared RLS gate or sensitive policies/RPCs; make `authSessionActive` fail closed on error/missing claim; confirm token lifetime | Local DB test refuses deleted-session token on owner table/RPC; unit tests fail closed; normal MFA/session journeys pass |
| [ ] | SEC-04 | Public booking has no abuse limit | Backend/owner | Turnstile + hashed IP/email throttle before writes; cap bookings/calendar events; generic blocked message | Repeated one-IP submissions bounded, no calendar call past cap; failed challenge creates no rows; normal booking succeeds |
| [ ] | SEC-05 | Image proxy DNS-rebinding/TOCTOU risk | Backend/security | Pin validated IP or egress proxy; block NAT64/6to4/mapped/private ranges; allowlist image hosts if practical | Mocked DNS shows pinned fetch; rebinding refused; range tests pass; public image renders |
| [ ] | PERF-01 | `/book` TTFB above proposed budget; awaits availability before HTML | Web/backend | Parallel bookings/calendar reads; stream shell via Suspense/loading; phase timing spans; timeout on token; short cache of external busy windows | Stub phases overlap; TTFB ≤500 ms with 300+300 ms stubs; hung calendar warns and renders form; clash recheck passes |
| [ ] | PERF-02 | Owner chat JS/CSS ships on public `/book` and `/sign-in` | Web/UI | Split `AuthShell`; lazy-load chat panel/chat; split workspace/chat CSS; keep chat owner-only | Public pages/manifests have no chat chunk/CSS; chat still loads/polls; public compressed transfer drops ≥21 KB |
| [ ] | PERF-03 | Owner pages repeat auth/session and eager chat/work-context reads | Web/backend | Request-cache `requireMember`; combine session/touch; lazy-load chat history/work context; keep fail-closed auth | Trace shows one auth/session check; chat data absent on initial load; revoked/MFA still redirects |
| [ ] | PERF-04 | `/` home executes four serial DB stages | Backend | Merge independent briefing/waiting reads; two-wave task/handoff IDs; consider home RPC; add spans | Query-counter shows ≤2 DB waves; existing tests pass; TTFB telemetry tracked |
| [ ] | PERF-05 | Cron per-row loops risk 90 s limit | Backend | Set-based RPCs/bulk upserts; deadline budget with deferrals; metrics/alerts; keep leases/idempotency | Loop-limit fixture ≤15 round trips and <45 s staging; timeout test leaves work claimable; metrics visible |
| [ ] | MEA-01 | No analytics/RUM/funnel or performance budgets | Owner/web/privacy + growth | Add privacy-safe analytics/Speed Insights or beacon; scrub token paths and PII; define budgets/alerts; CI bundle budget | Analytics loads; synthetic booking appears; tokens/PII absent from events; SLO doc/alerts verified; CI fails on agreed regression |
| [ ] | GRW-01 | `/book` captures no source/UTM/campaign and no Growth lead; F28 consultations 0 | Growth/backend | Capture first-touch source/referrer/campaign code; create/link Growth lead with RLS; pass booking→enquiry relation to F28 | Synthetic `/book?utm_source=instagram&utm_campaign=winter` creates attributable lead and one consultation; no PII in URLs |
| [ ] | GRW-02 | F27 content loader empty; no clear Growth links | Growth/backend | Load approved facts/quotes/awards/cleared assets/review states; show missing-input checklist; add links to content/results views | Completed project with approved fact/quote/asset produces case study; owner links visible; results owner-only |
| [ ] | GRW-03 | `/book` inherits private metadata; lacks booking details/OG/privacy link | Growth/design/developer + privacy | Route-level metadata/OG/canonical with owner crawl decision; add consultation vs site visit, 60-min duration, fee basis, location/format, response expectation, privacy link and website link | `/book` HTML has approved booking metadata, visit details and privacy link; private routes stay noindex; mobile check passes |
| [ ] | UI-01 | Client share panels lack body padding | Frontend/design | Add padded panel-body wrapper and `.portal-page`/`.portal-head` rhythm | 390/1440 px screenshots show ≥18 px panel padding on client token, signed-in client and sourcing share routes |
| [ ] | UI-02 | Sign-in loses email on verify/retry | Frontend/auth | Carry email in short-lived cookie/session, read-only display + use-another-email, preserve on invalid retry | Both sign-in pages keep email through verify/retry at 390 px |
| [ ] | UI-03 | Quick add/feed/document dialogs lack focus trap/restore | Frontend | Shared dialog primitive: focus entry, trap Tab, inert background, Escape close, restore focus | Keyboard test passes for all three dialogs at 390/1440 px |
| [ ] | UI-04 | Client RPC error shown as 404 | Frontend/client routes | Render temporary-unavailable state with retry/contact on RPC error; keep not-found for invalid/revoked only | Error fixture shows unavailable, invalid token still 404 |
| [ ] | UI-05 | Cancel booking/revoke links lack confirmation | Frontend | Inline confirmation naming affected booking/link, destructive final style, focus handling | First click reveals confirm; cancel leaves state; confirm executes; focus returns |
| [ ] | UI-06 | `.text-link` touch targets about 23 px | Frontend | Minimum 44 px phone hit height/padding; separate adjacent links | Computed hit height ≥44 px (or 24 px with spacing) at 390 px |
| [ ] | UI-07 | MFA setup swap loses focus/announcement | Frontend | Focus code input or setup key on reveal; polite live region; copy action | Keyboard-only activation focuses code input; screen reader hears ready status |
| [ ] | UI-09 | Growth/social tables hide columns/overflow on phones | Frontend | Horizontal scroll wrapper or stacked cards; remove column hiding | 320/390 px document scrollWidth ≤ innerWidth; all columns reachable; 1440 px unchanged |

---

## 3. Later — polish / planned

| Done | ID | Finding | Owner | Action | Acceptance check |
| --- | --- | --- | --- | --- | --- |
| [ ] | UI-08 | Passkey Remove `aria-expanded` always false | Frontend | Bind expanded state and `aria-controls` to confirm region | Expanded true while confirm open, false after cancel; `aria-controls` resolves |
| [ ] | UI-10 | State/reason chips render at 10 px | Frontend | Raise four chip classes to 12 px; audit other meaningful labels; document decorative micro-labels | Computed state/reason label size ≥12 px on follow-ups, questions, task panels and handoff map |
| [ ] | Optional | F16 variation impact product buildout | Product/backend | Only if owner wants variation impact instead of retirement: wire route/action, schema writes and margin/capacity feed | Owner decision recorded; tests and acceptance in WFL-04 pass |

---

## 4. Growth shortlist reference

Do not start paid spend, publishing, customer-list upload, lead contact or new tracking without explicit owner approval. Full table with metrics, guardrails and test/stop rules: [growth lane §4](lanes/growth-advertising.md) and [REPORT.md §7](REPORT.md). Order: (1) fix/measure `/book`, (2) trustworthy attribution, (3) approved service/pricing policy, (4) aftercare/feedback/referral loop, (5) capped local paid experiment only after 1–2.

---

## 5. Verification log

| Step | Who | Evidence to record | Result |
| --- | --- | --- | --- |
| Gate A — production migrations + hashes | Owner/DB admin | Read-only history output, backup reference, applied migration list, manifest diff, `npm run db:check` output | **Done:** 137/137 migration names in production history; manifest 137/137 applied hashes, 0 waived |
| Gate B — independent sign-off | Release lead + independent reviewer | Reviewer name, approval timestamp, review notes | **Done:** reviewer Mike Grant, approved `2026-12-17T19:56:10Z` |
| Gate C — rebuild, staging checks, promotion | Owner + Vercel/GitHub admin | Fresh deployment ID, staging smoke output, Vercel branch/check settings, manifest `promotionDecision`/`liveSha`, gate exit 0 | **Done for promotion:** `dpl_AEr…` READY/PROMOTED from `b22f525b`; manifest aligned; gate exit 0; flags `off`. **Open:** Vercel branch/check settings |
| Post-promotion record commit | Release lead | Branch push result, deployment list, manifest/test diff | **Done:** `c70c672d` pushed to `own/followup-release`; no new deployment; alias still `dpl_AEr…` |
| Live anonymous checks | Audit lead | Route status/headers/metadata/timings/assets, health, API 401, alias metadata | **Done:** 2026-12-17T20:01Z–20:03Z; see [live-verification.md](live-verification.md) |
| Vercel Deployment Checks / production branch / GitHub rules | Owner + Vercel/GitHub admin | Vercel checks list, project `productionBranch`, GitHub ruleset/required checks, Actions billing status | **Open:** checks `[]`; prior `productionBranch: main` not re-read/changed; GitHub rules unverified; Actions billing lock |
| Authenticated hosted journeys + visual/assistive review | Owner + reviewer | Redacted 320/390/1440 px screenshots, keyboard/screen-reader notes, signed-in journey results | **Open:** needs authorised test accounts and hosted access |
| Runtime logs, analytics/RUM and baseline metrics | Owner + web/operations | Logs, Web Analytics/Speed Insights export, RUM events, SLO/budget doc | **Open:** no export; app has no analytics/RUM; needs implementation and access |
| Rollout enablement smoke checks | Owner + release lead | Staging `/api/cron` 200, F15/F24/F27 real rows, shadow/pilot results, explicit flag approval | **Open:** flags remain `off`; do after P1 fixes and Gate D |
| Backup/restore and rollback drill | Owner/operations | Dated staging restore drill, RPO/RTO, rollback deployment record (`dpl_B2u…`/flags off) | **Open:** no runbook or drill evidence |
| Growth experiments | Owner + growth | Baseline, metric, guardrail, stop-rule results | **Open:** no spend/publish/contact authorised; run only after options 1–2 |

**No production change, migration, deploy, promotion, provider send or spend was made by this audit.**

