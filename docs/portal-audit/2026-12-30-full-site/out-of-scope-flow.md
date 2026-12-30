# Out-of-scope request flow — built 30 December 2026

How a client request outside the agreed scope becomes a separate agreement
and bill, how the owner edits and approves it, and what is still unverified.

## What happens

1. **Detection.** A client email to a studio mailbox is received by
   `POST /api/mail/inbound`. After the normal brief-reply check, the route
   calls `draftOutOfScopeFromInbound` (`web/lib/out-of-scope-intake.ts`). The
   sender must match an active `studio_client_memberships` row for a project
   with an agreed contract. Auto-replies, bounces, short messages and messages
   under 12 characters are skipped. Client change requests on the project page
   can be turned into the same draft with one click
   (`draftOutOfScopeFromClientRequest`); staff can also enter a request
   manually (`draftOutOfScopeManual`).
2. **Scope check and reason.** `assessClientTaskScope` compares the request
   with the latest agreed contract scope (rooms, deliverables, exclusions,
   revision allowance) and explains why it is out of scope.
3. **Suggested fee.** `suggestOutOfScopeFee` uses the agreed fee schedule
   (fee per room × extra items, rounded up to the nearest £50, £150 minimum),
   then a matching studio rate line or active policy minimum fee, then a
   clearly labelled £250 default.
4. **Draft agreement.** `buildOutOfScopeContract` fills a plain-English
   England and Wales template: what it covers, why it is out of scope, the
   additional fee and due date, work starts only after written acceptance and
   payment, exclusions, effect on the main appointment (consumer statutory
   rights preserved), changes/cancellation and jurisdiction. The owner can edit
   every field. This is a generic template, not legal advice; the owner should
   have it reviewed before relying on it for a live client.
5. **Bill.** `bill_lines` holds description and amount; the bill amount
   always equals the fee. The preview route renders a PDF inline
   (`Content-Disposition: inline`) and the workflow page shows it in an
   `<iframe>` on the same page, with no download or separate page needed.
   Draft bills are marked `DRAFT - not yet issued`.
6. **Owner approval (one click).** `studio_project_out_of_scope_approve`
   (owner-only security-definer RPC) does the whole hand-off in one call:
   - raises a `VAR-` invoice in `studio_income` with a 7-day due date;
   - records an out-of-scope `studio_scope_requests` row linked to the
     invoice and latest agreed contract;
   - queues the agreement email through `studio_private.queue_project_client_email`
     (task `out-of-scope:<proposal>` in the approved outbox, no direct send);
   - publishes the agreement by marking the proposal `approved`;
   - writes project activity.
   Approval is one-shot; a second call returns null.
7. **Client view.** `studio_client_out_of_scope_contracts` (client member
   only) returns approved agreements with the invoice reference and due date.
   `/client/projects/[id]` shows the agreement text, covers, exclusions, fee
   and a link to the matching invoice. The existing invoice summary already
   includes invoices linked to scope requests, so the `VAR-` invoice appears
   there too.

## Data and access

- Migration `web/supabase/migrations/20261230180000_out_of_scope_proposals.sql`
  adds `studio_out_of_scope_proposals` and three RPCs:
  - `studio_project_out_of_scope_save` — staff creates or edits drafts with
    strict length, control-character, list and bill-sum checks; one draft per
    `(source, source_ref)`.
  - `studio_project_out_of_scope_approve` — active owner only.
  - `studio_client_out_of_scope_contracts` — signed-in client project member
    only; returns approved rows only.
- The table has RLS: authenticated staff can select rows for projects they
  work on (no drafts are visible to clients); all writes go through the
  security-definer RPCs or the service role. `anon` has no execute right on
  the RPCs.
- The same migration recreates `studio_owner_record_security_event` so a
  non-integer or out-of-range `count` (for example `1e20`) is dropped instead
  of raising a cast error after the owner action succeeded.
- `ops/release-manifest.json` records the migration hash; it is one of the
  30 `unapplied_migration` entries until the owner applies it (O-01).

## Deep links

- Owner: `/projects/[id]/workflow#out-of-scope` → inline bill preview at
  `/projects/[id]/out-of-scope/[proposal]/preview`; approved rows link to
  `/finance?project=<id>#income-<invoice>` and `/projects/[id]/client-viewer`.
- Client change request → `#out-of-scope` draft (or button to create it).
- Client page: `#client-out-of-scope` → `#client-invoices`.

## Verified locally

- `web/tests/out-of-scope.test.ts` — 9 tests: plan/reason/fee suggestions,
  contract clauses, in-scope/unclear/revision behaviour, bill validation,
  money/date limits, email length/shape, inbound filtering and fake-db
  draft-once, PDF structure and multi-page output, static wiring of workflow
  page/actions/preview route/inbound route/client page.
- `web/tests/out-of-scope-db.test.ts` — PGlite with all 170 migrations:
  staff save/edit, anon/client refusals, bill-sum and control-character
  refusals, one draft per source email, staff cannot approve, owner approval
  creates exactly one invoice, scope request, outbox email and activity,
  replay returns null, client sees only approved agreements with the invoice
  and is blocked by RLS from the table, staff cannot read the client
  projection, and the C-03 `count` guard (1e20, 7.5 dropped; 12 stored).
- `npm run db:check`, `npm run typecheck` and `npm run build` (with bundle
  budget) pass; `node ops/verify-release.mjs --json` reports 0 unmanifested
  migrations and 0 hash mismatches.

## Not verified yet

- No browser run: the workflow form, inline PDF iframe, client page and
  mobile widths have not been viewed (O-06).
- No hosted round trip: inbound Resend webhook drafting, queued email send,
  PDF response on Vercel and the client sign-in view (O-09 after O-01 applies
  the migration).
- Legal review of the agreement template by the owner/solicitor (O-08).
- Automatic drafts rely on the client's sender address matching an active
  client membership; an email from an unknown address stays a normal intake.
- No e-signature capture: the client accepts by replying in writing and the
  owner records the decision; this matches the template wording.
