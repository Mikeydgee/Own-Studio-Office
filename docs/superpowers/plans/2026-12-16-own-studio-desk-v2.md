# Own Studio Desk: product specification and implementation plan

**Status:** Planning baseline, not a release or test report. Each item is pending until independently verified on the integrated build.
**Baseline:** live commit `41685475b8da015c10470a82312bd4e5cf4e3395`.
**Goal:** Clients can see and act on the right records without chasing the studio; John deals with genuine exceptions, not routine follow-up; Robin carries the right facts and evidence from request through completion.
**Approach:** Extend the existing Next.js/TypeScript Desk and Supabase data model with additive migrations and staged feature switches. Build a new authenticated client-facing viewer within Desk. Do not enhance or silently redirect the old token portal. Preserve it until invitations, access and cutover are separately checked.

## Release contract

- Owner, staff and client identities remain distinct. John stays staff unless separately authorised. Every client access check is bound to a named, verified project membership, including documents and any cross-project links. Use a stable project URL with expiring email sign-in and individually revocable access. Never put invoice details or personal data in an email subject or reusable URL.
- Internal financial or supplier details, private notes and other clients' data stay private. Staff counts and search results derive from the same role-filtered records they can open.
- Durable receipts include project, record and exact revision, actor, time and resulting status. Reading an update is not approval. Queue acceptance is not a send, event confirmation or payment. Stale or unknown states stay visible.
- Robin can research, draft, compare, and hand off reversible work using labelled assumptions. Client price estimates are explicitly provisional, based on dated inputs and supplier/order state. No firm quote, external communication, supplier order, invoice issue, calendar change or payment is executed by this programme against real services.
- Use synthetic local projects, mailbox, calendar, payments and model fixtures. No production migrations or deployment, changes to permissions, live integration testing or portal retirement in this implementation pass. Other live work should not be overridden.
- Money: integer pence, explicit currency, VAT basis and effective dates, append-only reversals or credits, stable idempotency keys. Never backfill fictional payment dates. Decisions and documents: explicit version IDs; replacing approval evidence is not allowed.

## Pre-pilot fixes

| ID | Requirement and implementation | Acceptance tests |
|---|---|---|
| FIX-1 | **A:** Replace broad free-text blocking with structured blockers/assumption metadata from the draft producer; preserve genuine unresolved material conditions and fail safely without rejecting ordinary business copy. | “approved estimate” and “writing to confirm installation” don't falsely block. A provisional measurement in a material commitment is flagged whether or not it uses a keyword. |
| FIX-2 | **E:** Derive staff badge counts from permitted records rather than owner-wide aggregates; retain role-accurate pending approvals and direct navigation. | Owner sees authorised totals, staff totals agree with visible records, opening chat does not clear approval, and client sees no studio badge. |
| FIX-3 | **B:** Treat held mail as deferred, not a signal to stop draining independently eligible work; select open required follow-ups by state and due time before pagination. | 301 closed records cannot hide an active due promise; held item preceding an eligible one does not stop the queue; outage cannot become falsely sent or contacted. |
| FIX-4 | **C/D:** Version all design/scope approval actions and receipt storage; surface ledger-linked payment status without using manually maintained flags as reconciled cash. | Superseded approval fails; accepted snapshot matches the displayed issue; payment/credit/reversal and due balance reconcile independently. |
| FIX-5 | **D/root:** Test booking/provider separation, including structured calendar errors and signed-in/checklist gates. Check required Calendar permissions through fake provider and document authorised reconnect requirements. | Missing grant shows reconnect or manual handling; no blind retry of an unconfirmed calendar event; owner/staff/client journeys cannot register a skipped test as passed. |

## Feature specifications and build steps

| # | Lane | Requirement and implementation steps | Acceptance evidence |
|---|---|---|---|
| 1 | A | **Persistent context:** resolve canonical project/room, store thread selection, propagate IDs to tasks and handoffs, recheck permissions server-side. | Two simultaneous projects; refreshing or handing off keeps the selected room without carrying another project's records. |
| 2 | A | **Job brief and evidence:** type goal, done criteria and permitted sources; retrieve by project, stage and relevance; attach dated source IDs/revisions to draft/dispatch. | Current approved evidence outranks stale or generic snippets; no project source from outside scope; missing evidence is explicitly called out. |
| 3 | A | **Verified facts and corrections:** store value, source and verification status; index draft dependencies; updating one fact flags affected items and preserves approval history. | Changing ceiling height flags affected lighting/joinery but leaves unrelated concept work intact; fitted orders remain blocked on verification. |
| 4 | B | **Autonomy boundary:** classify action types server-side; for commitments enforce approved snapshot, recipient and expiry; invalidate on edits or state changes. | Reversible draft continues; unapproved send/order, stale approval and double submission remain blocked. |
| 5 | B | **Client Promises:** store due dates, business owner, project/client evidence, and open/blocked/unknown/delivered states; list due exceptions ahead of closed history. | Overdue item discovered with large closed history; a provider acceptance does not close the promise before the required evidence. |
| 6 | C | **Versioned decisions and variations:** bind the visible packet to one immutable revision; client requests swap from an item; calculate provisional range from verified inputs; authorise firm quote then exact client acceptance. | Stale choice fails; same action replay is harmless; missing prices surface an open question; approving a change never places an order by itself. |
| 7 | C | **In-Desk viewer and milestones:** named/revocable project access, bookmarkable route, expiring sign-in, timeline with confirmed vs estimated dates, decision links and client-safe reconciled invoice status. | Invite, login, expiry, revocation, second household member, wrong project and safe invoice/document display tested with synthetic sessions. |
| 8 | F | **Enquiry to project:** deduplicate canonical enquiry, validate intended contact using named verified records and preserve source and missing fields. | Same intake twice yields one project; ambiguous contact is not attached or messaged. |
| 9 | F | **Measurement capture:** label survey/client/assumption sources, room, date and units; handle conflicts; block release for construction on unverified dimensions. | Concept proceeds with a marked placeholder; unverified or conflicting numbers cannot become construction facts. |
| 10 | C | **Handover/aftercare:** issue frozen client-visible pack of approved documents, open snags, date and responsibilities; create tracked aftercare tasks on appropriate completion evidence. | Open snag blocks final sign-off; exported packet is immutable and safe; replay creates one aftercare task. |
| 11 | B | **Answer and continue:** link response to exact task revision, acknowledge durable receipt and resume only once; stale answer returns to review. | Multiple submissions and worker retry give one draft run; nothing sends or spends from the answer alone. |
| 12 | D | **Booking and delivery receipts:** give requests and provider side effects stable IDs, persist separate outcomes, and show an unknown/reconcile queue rather than retry uncertain side effects. | Lost provider response, duplicate job and timezone edge do not lose bookings or make duplicates; history and new work remain separate. |
| 13 | D | **Quote to cash:** bind invoice lines to approved quote version, apply dated movements and credits/reversals, present safe invoice/due projection. | Partial payment, overpayment review, reversal and legacy unknown date all reconcile per record and reporting month. |
| 14 | D | **Order chain and margin:** join exact decisions to commitments, supplier order, delivery or cancellation and financial records. Keep commitments until authorised cancellation evidence. | Replacement preserves original chain; correct margin includes still-committed items; client fields exclude studio margins. |
| 15 | B | **Decision-ready review:** render recommendation, options, material cost/date impact, and evidence with the exact version before approval. | Missing data causes a visibly unresolved decision; editing recipient or artifact invalidates approval. |
| 16 | E | **Robin-first Home:** keep conversation primary, show owner’s exceptions count, permit direct records and reinstate last authorised personal workspace. | Phone and keyboard journeys pass; no duplicate navigation or role escalation; open decision counts survive reads. |
| 17 | E | **Scoped search:** search accessible history and return exact record/revision links, not just section links. | Older records open correctly within two actions on representative fixtures; no restricted record title/count, on direct route or search. |
| 18 | A | **UK practice context:** derive nation, property and stage for relevant guidance; date/version sources, distinguish studio default from measured or statutory fact. | England vs Scotland cases differ when appropriate; concepts proceed provisionally and unsupported compliance claims are rejected. |
| 19 | F | **Learn with review:** submit correction proposals, preserve source and scope, separate review/publish/retire by owner; no automatic prompt changes. | A correction is inspectable and cannot affect another project or future jobs until expressly published. |
| 20 | F/root | **Regression and client feedback:** private client feedback triaged to an owner; seeded project scenarios, deterministic evaluations and versioned reports demonstrate before/after behaviour. | Feedback is project-scoped; no unsolicited outbound message; two representative projects show interruption/draft quality/commitment metrics and record coverage. |

## Integration order and test-first sequence

1. Each lane adds a failing focused regression, observes it fail, makes the minimum behavior change, reruns it and saves a local commit with exact test output. Additive migration ranges A–F are 2026121801–06; no direct production application.
2. Integrate A/B safety contracts and E role counters. Integrate D invoice/order projection before C’s viewer consumers; integrate F context/feedback contracts as stable additions. Resolve overlaps by running both lanes' regressions. Independently review migration privileges and local upgrade path.
3. Exercise fresh install and upgrade from the released baseline, then lint, types, unit/integration suite, production build, signed-in synthetic Playwright on phone and desktop. Run memory-heavy jobs sequentially. Use provider fakes where appropriate; label untested live-provider behaviour distinctly.
4. Validate two synthetic projects: one enquiry-to-handover, one revised mid-procurement with supplier or delivery delay, partial invoice and client change. Owner, staff and each client see only what they should. Check keyboard, focus, narrow layout, safe expiration, stale links, dependency corrections, restart and recovery.
5. Run five actual check → written finding → fix → retest rounds **after the full integration gate**, not five deployments or five copies of the same test. Use a different lead reviewer from the change author where possible. For each round record target commit, findings and severity, action/justification, replacement commit, commands and results. Re-run prior regressions. If no safe improvement is supported, record why rather than invent a change.

| Round | Review lens | Success evidence |
|---|---|---|
| 1 | Correctness and data lifecycle | Baseline upgrade, complete project journeys, dates/receipt totals, negative cases. |
| 2 | Access, client privacy, record evidence | Role/project boundaries, expiry/revocation, exact decision and download provenance; defensive checks only. |
| 3 | AI context and interruption quality | Correct sources/room, proposed vs verified, approval boundaries and fewer needless escalations in synthetic comparisons. |
| 4 | Client and studio usability | Mobile, keyboard, payment clarity, delays, search and shared next step; measurable task completion. |
| 5 | Resilience and release readiness | Retry/failure/recovery, unchanged prior behaviour, reproducible build and rollback/legacy portal cutover plan. |

**Exit report:** requirements matrix with full/partial/blocked status, exact candidate and five round records, remaining risks and trade-offs, verification commands/receipts, and safe preview and cutover sequence. Never mark skipped checks as green or claim observed client impact without a real pilot.
