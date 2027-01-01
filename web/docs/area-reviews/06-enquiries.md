# Enquiries area review

Route: `/enquiries` (preview sample: `/preview?view=enquiries`). Staff and owner.
Prompt 6 of the Own. Studio Desk area improvements.

## 1. Audit findings

- **Hard to scan.** Each list row only showed reference, name, type, received date, pipeline status and an optional quote amount for the owner. The feed reader did not even select `brief`, so no summary was possible. The list had no next step, no missing-piece label and no link status.
- **Detail lived above the list.** Clicking an enquiry reloaded the page to `?enquiry=<id>`, placed a large detail panel above the list and pulled the reader away from their place. There was no drawer, modal or preserved list position.
- **Owner actions were a wall of inline forms.** Pipeline edit, quote, proposal PDF creation, proposal send and “Not a lead” were stacked `<details>` blocks in one panel. There were no accessible modals, full-page navigations lost typed input on validation errors, and the exact email was only visible as editable fields inside a disclosure.
- **Unclear states.** A list row never said “no reply yet”, “quote needed”, “proposal PDF not made”, “proposal ready to send”, “awaiting reply”, “converted to a project or task” or “marked not a lead”. Pipeline errors fell back to a generic banner while rows still looked like “New”. Quote-document errors were not distinguished from “no proposal PDF”.
- **Owner and staff separation was thin.** Staff saw only a status label and the owner note; there was no plain next step for staff, no staff-safe task/project actions inside the drawer, and owner money/proposal tools were only hidden by the render tree rather than kept out of staff data.
- **Missing record links.** There was no link to a project created from the enquiry, no lead state or Growth link, no linked-task search, and no “not a lead” state shown after marking.
- **Unavailable states.** Feed not configured, feed unavailable, empty feed, requested enquiry missing and pipeline/task-count failures were either one generic notice or not distinct. The empty feed said “no website enquiries” without saying new submissions will appear here.

## 2. What changed and new ideas

- **Readable list with summaries and one next step.** `getEnquiries()` now also reads `brief`; each row shows a clean, shortened brief summary, a status chip, a plain next-step sentence and compact labels for what is missing (no email on record, email not configured, project linked, tasks linked, owner-only quote, proposal PDF not made / ready / queued / attention / sent, lead stage, not a lead). Staff rows never include money, proposal PDF or lead labels.
- **Drawer over the list.** Selecting an enquiry opens an accessible `<dialog>` drawer (`id="enquiry-detail"`, `aria-labelledby="enquiry-title"`) over the list at the same scroll position. Close (button, Escape or backdrop) returns to the list URL with `scroll: false`; body scroll is locked while open. `?enquiry=<id>` still deep-links from Search, Growth and external links, and `#quote-documents` still anchors the proposal section.
- **“What this needs” card.** Each enquiry gets one plain state, why it is here and what is missing or waiting, the one next step, who it waits on (“Waiting on you / the owner / the customer / the email worker / the studio team”) and an “Owner only” tag when the next step is owner-only. A primary action button changes with the state: Update pipeline, Record quote, Create proposal PDF, Preview and send, Review the failed send, Open/Start a project, Start a task, Open Growth or Open Follow-ups.
- **Accessible modals with URL state and preserved input.** `?panel=pipeline|quote|proposal|send|lead` opens native `<dialog>` modals stacked above the drawer (pushState on open, replaceState on close, popstate sync, Escape/backdrop close, focus return). Pipeline note/status, quote amount/date, proposal details, proposal email and not-a-lead confirmation each have their own modal. The four data actions now use `useActionState`, return typed errors instead of redirecting and losing input, and restore every field from the submitted values. Success still redirects to the drawer with the existing `notice` codes and `#enquiry-detail`/`#quote-documents` anchors. `skipEnquiryLead` keeps its single-argument signature and filter pass-through so Growth’s form still works unchanged.
- **Exact proposal email before queueing.** The send modal shows editable recipient, subject and body plus a live “Exact email that will be queued” block (To, Subject, attachment file name and rendered body) and the required approval checkbox. Only the newest draft/attention version can be sent, following `quoteSendState`; email-off shows a plain message instead of a broken form. Retry send remains behind the existing owner-only `retryMail` rules.
- **Owner-only tools separated.** The drawer has a “Studio team actions” group (Start a task prefilled for Today, New/Open project, Customer record, Search linked tasks, Follow-ups) and an “Owner only” group (pipeline, quote, proposal PDF versions, lead/Growth state, not-a-lead). Staff see a plain note that quote, proposal and lead tools are owner only.
- **Data minimisation for staff.** The server strips `quote_pence`, `quote_sent_on` and other-row notes from staff progress data, does not query quote documents, lead skips or opportunities for staff, and only queries staff-visible project rows. Owner-only flags are filtered by `owner`.
- **Filters with URL state.** All / New / Active / Won / Lost chips with counts filter the list without leaving the page (`?filter=`), and the chosen filter survives drawer open/close and action redirects (filter is carried as a hidden field through actions). When pipeline data cannot be loaded, filters are hidden and statuses read “Status unavailable” instead of pretending to be New.
- **Honest states.** Distinct views for feed not connected (owner link to Integrations, staff wording without an inaccessible link), feed unavailable, empty feed, requested enquiry missing, pipeline error, task-count error, proposal-state error and project/lead link error. Preview keeps full detail and state rendering with save actions hidden.
- **Integrations.** Customer record via `customerHref` (preview-aware), Today prefill `/?new=1&enquiry=<id>&reference=<reference>&lane=<lane>&assignee=pam#new-task`, `/projects/new?enquiry=<id>`, linked project `/projects/<id>`, linked-task search `/search?q=<reference>`, owner links `/growth#pipeline` and `/follow-ups#due`.
- **Project link fallback.** Projects created by `createProject` currently store `source_ref = enquiry.reference` but not `source_enquiry_id`. `linkEnquiryProjects()` links by `source_enquiry_id` first and otherwise by matching `source_ref` to the enquiry reference (never stealing a project that already has a different `source_enquiry_id`). Suggestion for the Projects stream: set `source_enquiry_id` when creating a project from an enquiry.

## 3. Files changed

- `web/lib/enquiries.ts` — `EnquiryFeedRow` with `brief`; `getEnquiries()` selects `brief` from the bridge and snapshot feed.
- `web/lib/enquiry-pipeline.ts` — pure state helpers: `parseEnquiryFilter`, `enquiryFilterOf`, `enquirySummary`, `enquiryStep`, `enquiryFlags`, `visibleEnquiryFlags`, `linkEnquiryProjects`, `enquiryLeadStages`, `EnquiryActionState` and related types.
- `web/lib/quote-document.ts` — added `newestQuoteDocument()` and `quoteAmountInput()`.
- `web/app/enquiries/actions.ts` — `useActionState`-compatible owner-only actions with validation errors that keep input; `skipEnquiryLead` unchanged in shape, carries filter.
- `web/app/enquiries/page.tsx` — loads all records for the visible enquiries, staff-safe data stripping, owner-only documents/leads/skips, project links, task counts, split error flags, `filter` and `panel` params.
- `web/app/enquiries/view.tsx` — client view with list summaries, filters, drawer, state card, owner/staff tool groups and accessible modals.
- `web/app/enquiries/enquiries.module.css` — new styles scoped to the drawer, modals, list, chips and filters (no shared CSS edits).
- `web/tests/enquiry-pipeline.test.ts` — new tests for filters, summaries, staff/owner steps, proposal states, flags, staff filtering and project linking.
- `web/tests/quote-document.test.ts` — added `quoteAmountInput` and `newestQuoteDocument` tests.
- `web/docs/area-reviews/06-enquiries.md` — this note.

No migration was needed: all reads use existing tables/RPCs (`studio_enquiries`, `studio_quote_documents`, `studio_outbox`, `studio_projects`, `studio_opportunities`, `studio_enquiry_lead_skips`, `studio_enquiry_task_counts`) and writes keep the existing security-definer RPCs/upsert. No new dependencies. No changes to `web/app/preview/page.tsx`, shared CSS, README or `web/tests/security.test.ts`. `tests/security.test.ts` and `tests/enquiry-lead-sync` style tests still pass.

## 4. Shared-file notes and contracts

- **Preview:** `Enquiries` keeps every existing prop and adds optional props with safe defaults, so `web/app/preview/page.tsx` needed no edit. `/preview?view=enquiries` and `/preview?view=enquiries&enquiry=sample-enquiry-home` both render the new list/drawer states (sample data shows “No reply yet”, “Proposal PDF not made”, etc.); save buttons are hidden in preview.
- **URL contract:** `?enquiry=<uuid>` opens the drawer; `?panel=pipeline|quote|proposal|send|lead` opens a modal (live); `?filter=all|new|active|won|lost` filters; `?notice=` codes are unchanged. `#enquiry-detail` and `#quote-documents` are preserved.
- **Today prefill:** uses the existing `/?new=1&enquiry=<id>&reference=<ref>&lane=<lane>&assignee=pam#new-task` contract without editing Today.
- **Follow-ups / Growth:** record-level deep links are not supported by those areas yet, so links go to `/follow-ups#due` and `/growth#pipeline`. If set-2 Follow-ups/Growth add `?followup=` / `?lead=` params, these links can be updated then.
- **Projects:** suggest setting `source_enquiry_id` in `createProject` when the hidden `enquiry` field is present (currently `source_ref` only). The enquiries link still works through the reference fallback.

## 5. Verification

Run in `.worktrees/06-enquiries/web`:

- `npm run typecheck` — pass.
- `node --experimental-strip-types --test tests/quote-document.test.ts tests/quote-send-state.test.ts tests/quote-pdf.test.ts tests/enquiry-pipeline.test.ts` — 22 tests, 22 pass.
- `npm run db:check` — migrations test pass (1/1).
- `npm run build` — pass.
- `STUDIO_DEMO_ENABLED=true npx next dev -p 3106` smoke check with `curl`:
  - `/preview?view=enquiries` → 200, contains row state labels and next steps.
  - `/preview?view=enquiries&enquiry=sample-enquiry-home` → 200, contains `enquiry-detail`, “What this needs”, owner tools, “No proposal PDF is stored yet”.
  - Server stopped afterwards.
- Full `npm test` — 283 pass, 1 fail: `staff accept or decline one requested reschedule with a real calendar and mail outcome` (`AssertionError: enough future booking slots`). This is the known base-branch date-dependent Bookings failure on 29 Dec 2026 and is not caused by this area; the Bookings stream owns its fix.

## 6. What could not be checked

- No live Supabase session or `.env.local` in the worktree, so live `/enquiries` reads and the server actions (pipeline save, quote save, PDF creation/upload, proposal queue, retry, not-a-lead, filter redirects) were not run against a real database. They are typechecked and use the existing RPCs and permission checks.
- No browser/visual pass (no screenshot tool in the worktree). Modal focus trapping, Escape/back stack and layout at each screen size should be tried in a browser on the merged branch.
- Preview hides write actions, so modal open/close and `useActionState` error preservation were not exercised interactively.
- `outbound` email sending, PDF storage and the worker were not exercised; email-off wording is covered by pure tests and by inspection.

## 7. Suggested `web/README.md` updates

- In “Connect the Own. website enquiry database” / “The business loop”: `/enquiries` now shows a brief summary, one plain next step and missing-piece labels per enquiry; `?enquiry=<id>` opens an accessible drawer; owner tools (quote, proposal PDF, exact-email approval, not-a-lead) open in URL-state modals (`?panel=`) that keep typed input on validation errors; staff see staff-safe steps and never receive quote amounts, proposal state or lead state; `?filter=all|new|active|won|lost` filters the list.
- Note the project link fallback (matching `source_ref` to the enquiry reference) until Projects stores `source_enquiry_id`.
- Note that sending a proposal still queues through the approved email queue (`studio_queue_quote_document`) and only the newest draft/attention version can be queued; retry remains owner-only.
