# Area review 10: Finance

Route: `/finance` (labelled Finance for owners and Expenses for staff). Related: the project costs link from `/projects/[id]` and the owner CSV export at `/finance/export`. Staff submit expenses and see only their own rows; owners see the ledger, totals, CSV, invoice dates, payments and voiding.

## 1. Audit findings

- **Next steps were hidden.** Each row showed a status pill, tags and up to three inline owner forms (invoice date, paid date, a collapsed void form). A row never said what to do next, and staff rows showed no next step or explanation of what only the owner can do.
- **Rows were dense.** Supplier, category, status, duplicate/receipt flags, project, net, VAT, paid date, purchase, approved change, notes and links were all printed in one stack. The eye could not scan supplier, reference, amount, state and one next step.
- **No receipt-link action.** Missing receipt links were flagged, but there was no way to add or fix a link after submission. The only path was to submit a new expense.
- **Duplicate warnings had no review.** A row was flagged "Possible duplicate" without showing which row it matched or letting the owner compare the two and resolve it on the page.
- **Forms jumped the page and lost input.** Mark invoice received, mark paid and void were inline forms on every row; the add-expense form was an inline `<details>` panel using redirects, so a validation error lost everything typed.
- **No row details or URL state.** There was no detail view, no open-record URL, no way to return to the same date range or scroll position after an action, and no preserved range/filter in redirects (only the project filter survived).
- **Totals did not name their rows.** The three figures showed amounts and a small note. The counts were not shown, the rows behind each total could not be opened, and it was easy to confuse "Paid in this period" (paid date in range) with the ledger list (document date in range).
- **Staff vs owner was thin.** Staff saw only their own rows, which is right, but the page did not explain the boundary, staff saw no next-step wording, and nothing distinguished what staff may fix (their own receipt link) from owner-only invoice, payment and void actions.
- **Unavailable and empty states.** A failed expense read still rendered a zero summary and an empty ledger, so "no data could be loaded" looked like "no expenses". Supporting list errors (projects, purchases, approved changes) were silent. An empty filtered range did not offer a direct way to change the range or clear filters.
- **Integration links.** Linked purchases and approved changes were plain text, not links to Procurement and the project's decisions. The project, receipt and CSV links existed but were not connected to the row's range state.

## 2. What changed and new ideas

### Pure helpers (`web/lib/finance.ts`)
- Existing money parsing, summary, filtering, duplicate detection and CSV helpers keep their behaviour and signatures.
- Added `expenseFlags` / `expenseFlagLabels`: missing-piece flags per row — **Possible duplicate**, **Committed, not invoiced**, **Invoiced, not paid**, **No receipt link**. Voided rows have no flags; a committed row does not need a receipt yet.
- Added `expenseNextStep`: one plain next step per row with the primary action, the dialog it opens, whether it is owner-only, who it waits on, and the flags. Priority: voided → no action; possible duplicate → review duplicate; committed → record invoice date; invoice or payment without a receipt link → add receipt link; invoiced with receipt → mark paid; paid → nothing waiting. Staff text says waiting on the owner and hides owner-only actions; staff can still add or fix the receipt link on their own submission.
- Added `isReceiptUrl` (HTTPS only, up to 2,048 characters), `likelyDuplicateExpense` and `duplicatePeers` (the exact other active rows a row may repeat), and `expenseTotalBuckets`: the exact rows, counts and totals behind **Open commitments**, **Invoices to pay** and **Paid in this period**, matching `expenseSummary` to the penny. Committed and invoiced totals count every open row for the project across all dates; paid counts rows whose paid date is in the range.
- Added `financeRangePresets` (This month, Last month, Last 30 days, This year) using studio calendar dates, including the January year boundary. Added `isExpenseDialogPanel` and `isExpenseTotalKey` guards for URL values.
- New `web/app/finance/form-state.ts` holds the add-expense form value/state types so validation errors can keep typed input.

### Database (`web/supabase/migrations/20261229100000_expense_receipt_link.sql`)
- New owner-and-submitter function `studio_expense_set_receipt(p_expense, p_prior_version, p_receipt_url)`. The studio owner can set or replace the receipt link on any non-voided row; a member can set it on the row they submitted (`submitted_by = auth.uid()`). It requires MFA and enabled membership through `studio_private.project_staff()`, requires a version match, rejects voided rows and rejects anything that is not an HTTPS link up to 2,048 characters. Execute is revoked from public/anon and granted to authenticated and service_role.
- Amounts, invoice dates, payment and void remain owner-only through the existing functions and RLS.

### Page (`web/app/finance/page.tsx`)
- Reads the ledger with the member's session client (existing RLS: owner sees all, staff see their own), plus projects, non-voided approved/ordered purchases and approved decisions.
- Builds `expenseSummary`, the three exact total buckets with counts and rows, duplicate ids and the selected row's duplicate peers, and resolves URL state: `?from=&to=`, `?project=`, `?evidence=1`, `?add=1` (kept for old links), `?total=committed|invoiced|paid`, `?expense=<id>&panel=details|invoice|paid|receipt|duplicate|void`, `?panel=range`.
- Distinguishes a failed ledger read (hides totals, warnings and ledger; offers Refresh) from failed supporting lists (keeps the ledger, says links and labels may be missing) and from a missing/unknown expense id.
- Staff never receive totals, buckets or CSV controls. A row opened by URL must be in the member's visible rows; otherwise the "Expense not found" dialog explains it.

### Interactions (`web/app/finance/view.tsx`, client component; `web/app/finance/actions.ts`)
- **Scannable ledger rows.** Each row leads with state pill, category and missing-piece chips, then supplier, amount, reference, document/paid dates, links (project, purchase in Procurement, approved change in the project's decisions, receipt) and one **Next step** line. The primary action button is on the row; **Details** opens the full record. Voided rows stay visible with their reason, dimmed, and have no actions.
- **Accessible URL-state dialogs.** Native `<dialog>` modals opened from URL state, with `showModal()` focus trapping, Escape/backdrop/close, labelled titles, focus return to the trigger and preserved scroll position:
  - **Details** — status, next step, flags, category, dates, gross/net/VAT, project link, linked purchase link, approved change link, receipt link, notes and void history, with owner actions (Record invoice date, Mark paid, Add/Edit receipt link, Review duplicate, Void) or staff-safe actions (Add/Edit receipt link, View duplicate) and an "Owner only" note.
  - **Record invoice date** — date input (minimum document date, maximum today), explanation of the move from Committed to Invoice received, server validation kept as the final check.
  - **Mark paid** — date input; warns when paying directly from Committed because no invoice date is recorded.
  - **Add/Edit receipt link** — HTTPS URL form; staff can fix receipts on their own submissions; explained that only the link is stored.
  - **Review possible duplicate** — compares the row with its matching peers (amount, reference, date, status, notes), links each peer to its own details or void dialog for owners, and lets the owner keep both and close. Staff see a read-only comparison and an owner-only note.
  - **Void this expense** — confirmation with the warning that the row and reason stay in the ledger, a required reason (up to 500 characters) and a danger action.
  - **Add an expense** — modal form for staff and owners. Project/category, supplier/reference, dates/status, amount/VAT, optional purchase or approved-change link filtered to the selected project, receipt link and notes. It uses `useActionState`; validation or RPC errors keep every typed value and show a plain message instead of redirecting and losing input. Purchase/change selects reset when the project changes; overhead expenses cannot link a project purchase or change.
  - **Date range and filters** — quick presets, custom From/To, project and "Only invoices or payments without a receipt link". The GET form applies the range and closes the dialog.
  - **Total detail** — clicking any of the three totals opens the exact rows it counts, with count, total, the counting rule, and an **Open row** link to each row's details.
- **Totals name their rows.** Each summary card is a link showing amount, row count and counting rule (for example "3 rows · Not yet invoiced, all dates" or "2 rows · Payment date 1 Dec 2026 – 31 Dec 2026"), with a note below repeating the rule and the active entry count. A total failure keeps the summary hidden.
- **Actions preserve place.** `actions.ts` validates and keeps `from`, `to`, project filter and receipt-missing filter on every redirect. Successful invoice/payment/receipt/void actions revalidate `/finance` and reopen the row's details with a notice, so totals and warnings update at once; closing returns to the ledger with the same range and filters. Validation failures reopen the same field or panel with a specific message (`invalid-invoice`, `invalid-paid`, `invalid-receipt`, `invalid-void`). Stale versions or out-of-order dates return a clear "changed" message.
- **Honest states.** Unavailable ledger shows an alert with Refresh instead of zero totals; empty filtered view explains whether the range/filter caused it and offers Add expense, Change date range and Clear filters; links/names missing due to a supporting read failure are called out; owner saw no rows vs staff no submissions have distinct wording. Evidence warning count links to the filtered list or says it is already showing those rows.
- **CSV unchanged and range-aware.** The owner-only, MFA-gated export route already filters by `from`/`to` and project; the Download CSV link keeps the selected range and project and its tooltip explains that voided rows stay for the audit trail.
- New styles live only in `web/app/finance/finance.module.css` (dialog styles follow the existing bookings dialog pattern). No shared stylesheet, `preview/page.tsx`, README or dependency was changed.

## 3. Files and migrations added/changed

- `web/lib/finance.ts` — new flags, next-step, receipt URL, duplicate peer, total bucket, range preset and URL guard helpers; existing helpers unchanged.
- `web/app/finance/form-state.ts` (new) — add-expense form values/state and parser.
- `web/app/finance/page.tsx` — bucket/peer resolution, URL state, unavailable vs links-unavailable handling.
- `web/app/finance/actions.ts` — `useActionState`-compatible `submitExpense`, context-preserving redirects, `setExpenseReceipt`, specific validation notices.
- `web/app/finance/view.tsx` — client view with scannable rows, clickable totals and accessible dialogs.
- `web/app/finance/finance.module.css` — row, flag, summary, dialog, compare and range styles.
- `web/supabase/migrations/20261229100000_expense_receipt_link.sql` (new) — owner/submitter receipt-link function with execute grants.
- `web/tests/finance.test.ts` — kept the 8 existing tests and added 7 (receipt URL guard, flags, next steps owner vs staff, duplicate peers, exact total buckets, range presets, URL guards).
- `web/tests/finance-receipt.test.ts` (new) — PGlite test applying all migrations and proving submitter/owner/other-staff/disabled-member/anon rules, invalid URL rejection, stale version rejection, voided-row locking and unchanged owner-only payment/void rules.
- `web/docs/area-reviews/10-finance.md` — this review.

## 4. Shared-file edits and cross-area notes

- No shared files were edited: `web/app/projects/*`, `web/app/sourcing/*`, `web/app/enquiries/*`, Today, `web/app/studio.css`, `web/app/business-loop.css`, `web/app/preview/page.tsx`, `web/README.md` and `web/tests/security.test.ts` are untouched. No new dependencies.
- `/finance?project=<id>` remains the project costs entry point used by `web/app/projects/[id]/page.tsx`; Finance now honours that filter (and keeps it in every dialog/action URL), and the summary totals cover all dates for the project. **Suggestion for the Projects stream (not edited here):** the project "Project costs" panel could show the project's open commitments and invoices to pay from `expenseSummary(rows, ...)` and link with a short next step; the link itself already works.
- Procurement links on rows point to `/sourcing?project=<projectId>#project-<projectId>`, the existing board anchor and focus parameter on `/sourcing`. The buying view has no per-item anchor, so a linked purchase opens the project group; **suggestion for the Procurement stream:** if item ids become anchors, Finance can append them. No cross-area files were changed.
- Approved-change links use `/projects/<projectId>#decisions`, the existing decision register anchor. Receipt links are external HTTPS links opened with `rel="noopener noreferrer"`.

## 5. Verification

Run in `.worktrees/10-finance/web`:

- `npm run typecheck` — pass (exit 0).
- `node --experimental-strip-types --test tests/finance.test.ts` — 15 tests, 15 pass, 0 fail (8 existing + 7 new).
- `node --experimental-strip-types --test tests/finance-receipt.test.ts` — 1 PGlite test, pass (all migrations apply, then owner/submitter/other-staff/disabled/anon receipt-link rules and unchanged owner-only payment/void checks).
- `npm run db:check` — migrations test pass (1 pass).
- `npm run build` — pass (exit 0; `/finance` and `/finance/export` compiled).

## 6. What could not be checked

- No browser or visual pass was done: the worktree has no `.env.local` and no live Supabase credentials, and `/finance` is sign-in protected (there is no Finance preview sample view). Dialog layout, focus order, Escape/Back behaviour, responsive widths and real action redirects were checked by code review, typecheck, unit tests and build only.
- No live Supabase round trip was exercised for submitting an expense, invoice/payment/receipt/void actions, dialog redirects, totals refresh or CSV download. The database rules are covered by the PGlite tests and unchanged security tests; the UI actions are typechecked and built.
- No real external receipt link was opened, and the `/finance` redirect after opening it was not exercised.
- The `web/tests/security.test.ts` suite was not run in this worktree (shared file; no edits), though its migrations test was run via `npm run db:check` and it loads the new migration cleanly.

## 7. Suggested `web/README.md` updates

In **Finance and expenses**, replace the paragraph with:

> The **Finance** page is the studio ledger. Staff can submit an expense for a project or studio overhead. Owners see every row and the three totals; staff see only their own submissions and never see the ledger, totals or CSV.
>
> Each row shows the supplier, reference, amount, state, missing-piece chips (possible duplicate, committed not invoiced, invoiced not paid, no receipt link) and one plain next step with the primary action on the row. **Details** opens the full record in an accessible dialog without leaving the page. Actions open URL-backed dialogs and keep the selected date range, project and receipt filter: record an invoice date, mark paid, add or edit the HTTPS receipt link, review a possible duplicate against the matching rows, void with a reason, add an expense, choose a date range, and open the exact rows behind each total. Closing a dialog returns to the same place and scroll position.
>
> Owners can add or fix receipts on any non-voided row; the member who submitted an expense can add or fix the receipt link on their own row (`studio_expense_set_receipt`). Recording invoice dates, marking paid and voiding stay owner-only. Voided rows stay in the ledger with their reason and are excluded from totals and warnings. The three totals explain what they count: open commitments and invoices to pay count every open row for the project/studio across all dates; paid counts rows whose payment date is in the selected range. Clicking a total lists those exact rows. **Download CSV** exports the selected date range and project (voided rows stay for the audit trail). The receipt stays in your document store; the Desk stores the HTTPS link only.
>
> Apply [20261212800000_finance.sql](supabase/migrations/20261212800000_finance.sql) and then [20261229100000_expense_receipt_link.sql](supabase/migrations/20261229100000_expense_receipt_link.sql). Owners can open a project's finance page from **Project costs** on the project; the project filter is kept through every action and dialog. All amounts are calculated in pence and shown in GBP.
