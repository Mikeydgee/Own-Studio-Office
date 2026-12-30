# Rollout reliability follow-up (full-site audit, 30 December 2026)

Follow-up to the 30 December 2026 full-site audit findings for the rollout-gated
workflows (F03, F06, F15, F16, F24, F27, F28) and the background rollout jobs.
F01–F28 remain `off`; these fixes are code and test coverage for rollout readiness.

## What changed

- **F24 month-end close (BQ-02 / MNY-03).** `runReconciliation` now normalises the
  form period `YYYY-MM` to `${YYYY-MM}-01` for `studio_reconciliation_run.period`
  (a `date` column), through `lib/rollout/reconcile-store.ts`. Lookup, insert and
  exception upsert errors are checked and reported as failed notices instead of
  being ignored. `YYYY-MM` stays in the UI and export.
- **Accepted work from the ledger (BQ-03/04/05, MNY-01/02/04).** New
  `lib/rollout/accepted-basis.ts` reads non-void `studio_income` rows with an
  `accepted_quote_id` (and accepted `studio_proposal_basis` rows without an
  invoice) instead of the impossible `studio_quote_documents.status in ('accepted','won')`.
  Net fees are separated from VAT using the stored line trace or policy VAT rate;
  unknown VAT is left `null` and flagged in `missingRefs` / `incomplete`.
  `loadReconcileContext` now supplies accepted quote schedules, quote ids and VAT
  on invoices, VAT rates/treatments on expenses, substitutions, ledger movements,
  opening/closing balances and per-source `sourceHealth`.
- **F28 attribution (BQ-10, GA-08).** `loadAttributionData` loads accepted quotes
  from the ledger, links bookings to enquiries through `studio_bookings.enquiry_id`,
  and returns `sourceHealth` / `unavailable`; query errors mark the cohort incomplete
  instead of showing zero.
- **F27 content evidence (BQ-10, GA-09).** `loadContentData` reads approved
  `studio_brief_revision` facts, approved client quotes/awards recorded as approved
  brief facts, accepted proposal services and rights-cleared approved derivatives;
  closeout now checks `signoff_status === 'signed'` instead of `'approved'`.
  Failed evidence reads withhold the pack preview and show an unavailable notice
  rather than an empty pack.
- **F06 approvals (BQ-06 / WFL-01).** Decisions are now labelled honestly as
  non-binding owner notes: the source record is not changed by the approvals page.
  The action reloads the source record (task, document, email template, variation
  or sourcing item) before issuing and before recording, rejects missing,
  already-actioned or newer revisions, and no longer hard-codes
  `sourceAvailable: true` / `alreadyQueued: false`.
- **F03 response deadlines (BQ-07 / WFL-02).** The cron response job now creates
  obligations for new enquiries and advances existing open/acknowledged obligations
  with the current clock, persisting state and queueing one `response_alert`
  notification per threshold (`due_soon` and `breach`), tracked by new
  `due_soon_notified_at` / `breach_notified_at` columns.
- **Cron reliability (BQ-08/09, OPS-01/02, PF-05).** All six rollout jobs now use
  keyset pagination with deterministic order, caps and checked read/write errors,
  run under one 45 s deadline with per-job duration metrics, surface failures under
  a distinct `rollout` worker error, and order/paginate aftercare while skipping
  any existing cycle (any state).
- **Release record (BQ-11).** `ops/release-manifest.json` now records hashes for
  all 169 candidate migrations (updated after the security, accounts and
  measurement / session-gate migrations merged); `appliedMigrations` (140) and
  the promoted commit/live/deployment fields are unchanged.
  `node ops/verify-release.mjs` reports no `unmanifested_migration` or
  `migration_hash_mismatch`; the remaining 29 `unapplied_migration` errors
  require owner-applied migrations or explicit waivers and sign-off before
  promotion.

## Migration

`20261230172000_rollout_fixes.sql` adds booking source/lead columns
(`enquiry_id`, `opportunity_id`, `source_channel`, `source_campaign`, `source_ref`),
the two response-notification timestamp columns and the `response_alert`
notification kind.

## F16 decision (BQ-12 / WFL-04)

F16 variation-impact remains **unreleased and off**. The module
`lib/rollout/f16-variation.ts` is not wired to any route, action or margin feed,
and no navigation or flag exposes it. Any future wiring must add the route/action,
persistence, F15 margin feed and idempotency tests in a separate approved change.

## Checks run

- `npm run typecheck` — pass.
- `npm run db:check` — pass (all migrations apply from scratch in PGlite; 169 on the merged branch).
- `node --experimental-strip-types --test tests/rollout-fixes.test.ts` — 11 pass
  (accepted basis, F15/F24/F27/F28 loaders, F24 period/error persistence, cron
  deadline pass, 30-row pagination, aftercare ordering, injected cron error and
  deadline deferral, F06 record-only decisions).
- Focused regression runs: `rollout-db.test.ts`, `rollout-f01.test.ts`,
  `rollout-f02-f12.test.ts`, `rollout-f13-f20.test.ts`, `rollout-f21-f28.test.ts`,
  `worker-run.test.ts`, `worker-mail.test.ts`, `release-readiness.test.ts`,
  `release-verifier.test.ts` — all pass.

## Not verified here

- Flags F01–F28 stay `off`; no hosted signed-in run, real threshold alert delivery
  or real ledger/reconciliation write was exercised against Supabase.
- The Growth overview header link to `?view=content` / `?view=results` lives in
  `app/growth/page.tsx` (owned by the growth fix) and is not part of this note.
- Release promotion still needs owner-applied candidate migrations, waivers for the
  25 unapplied migrations and a new sign-off; no waiver or sign-off was created here.
