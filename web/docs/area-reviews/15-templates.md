# Area review 15: Templates

Route: `/templates`, the fill-in pages `/templates/fill/[key]`, `/templates/library`, and Send from a template on a Today task. Staff can view approved templates and draft or propose revisions; only the owner approves or rejects a revision and sends. Date: 30 December 2026.

## 1. Audit findings

- **Templates were hard to browse and preview.** Approved templates were grouped by use case, but every card hid its wording in a `<details>`: raw `{{field}}` text, no rendered sample, no field chips saying what was needed or which fields were custom, no search, and no in-page preview. The only way to send was to leave the page for a task on Today.
- **Review decisions lacked context.** Waiting revisions showed a change note and a raw proposed email, but no author, no side-by-side view against the approved copy, no clear sentence saying what approval or rejection would do, and no field or sign-in-field warning. Approve and reject forms sat inline on the card with a free-text note visible for both and no check that a rejection carried a reason.
- **Awaiting and rejected drafts were unlabeled.** The list marked only "your submission"; authors had no role label, the rejection reason was not shown as a reason, and revising opened another inline `<details>`.
- **The brand library buried the studio templates.** One `<details>` listed all 48 emails flat, with no grouping, search, or imported markers. The summary said "48 emails and 27 PDF masters" without saying that 27 are studio masters and 21 are system reference messages. Importing passed `imported` and `failed` counts in the URL that the page never displayed.
- **Today's send form hid its reasons.** The "Send from a template" form disabled the button when fields were missing without naming them, showed sign-in fields as "Managed by authentication" without explaining why sending was blocked, listed templates without use case or version, and reset values on switch without saying so. Its preview was a separate ad-hoc block, not the same component used elsewhere.
- **Read failures looked like empty data.** Template and revision read errors were merged into one flag; the page still showed "No approved templates yet", zero counts, and empty review sections. A revision read error could look like missing text on an individual card. There was no retry and no refresh timer.
- **Email configuration was not stated.** When outbound email was not configured, the owner got no notice on `/templates` that sending from Today stays off.
- **No URL state or dialogs.** Opening a template, comparing a revision, revising or importing happened in inline disclosures. Refresh, Back and shared links could not reopen a record, closing lost the list position, and focus handling was left to `<details>`.
- **Dead ends and missing links.** Cards had no deep links for use cases or specific templates (Follow-ups and Growth linked to `/templates` generically), no link to the Today review queue, and no sign of recent template sends or delivery states even though the outbox records `template_id` and `template_version`.

## 2. What changed and new ideas

### Pure helpers (`web/lib/email-template.ts`)

Existing exports keep their names and behaviour. Added:

- **Field report:** `protectedMergeField` (single source for sign-in field names, now reused by `template-fields.ts`), `templateFieldReport` returning standard, custom, sign-in-managed and still-missing fields.
- **Sample preview:** `sampleTemplateValues(useCase, today)`, `templatePreviewParts` (splits filled values from missing `{{field}}` tokens so missing fields can be marked and announced), and the shareable `TemplateMessagePreview` component (`web/app/templates/message-preview.tsx`).
- **Revision comparison:** `templateRevisionCompare` computes a subject change flag and a line-by-line LCS diff with added, removed and unchanged counts, caps at 300 lines per side, says when it truncated, and gives a plain summary. First versions say there is no approved copy yet.
- **Plain next steps:** `templateNextStep` covers approved, approved with a revision waiting, waiting for approval and rejected (with reason); `templateReviewImpact` says what approving or rejecting does to the live version.
- **Authors:** `authorLabel` turns an id into "You", "Studio owner", "Staff member" or "Studio member" without inventing emails or revealing names the viewer cannot read.
- **Sends:** `templateSendStatusLabels`, `TemplateSendRow` and `templateSendsFor` filter the outbox rows recorded with `template_id` and `template_version`.
- **Filtering and URL state:** `filterTemplateRecords` (use case plus search over name and visible wording, ordered by use case then name), `parseTemplatePanel`, `parseTemplateUseCase`, `parseTemplateQuery`, `parseTemplateRevision` and `templateHref` build `/templates?use_case=…&q=…&panel=read|compare|revise|new|library&template=…&revision=…&group=…&library_q=…#template-<id>` safely.
- **Brand library:** `isSystemBrandEntry`, `brandLibraryEntries`, `brandLibraryGroups` and `brandLibrarySummary` group entries (Documents, Account access, Security, Desk notifications), mark studio emails, PDF masters, imported entries and system reference messages, and count imported versus missing studio emails.

### Page (`web/app/templates/page.tsx`)

- Reads templates, revisions, owner-only outbox template sends (latest 60) and owner-only member roles (`studio_owner_member_list`) in parallel, with each source's error reported separately. A failed roles lookup falls back to "Studio member"; a failed outbox read says "Recent sends could not be loaded".
- Resolves and validates all URL state (`notice`, `imported`, `failed`, `use_case`, `q`, `panel`, `template`, `revision`, `group`, `library_q`), passes `outboundConfigured()` and the 48 brand-library entries as plain data, and gives London "today" for sample previews.
- No database change was needed: approval records, revision history, author ids, template version on the outbox and RLS already existed. No migration was added.

### Page view (`web/app/templates/view.tsx`)

- **Header and summary:** owner and staff get explicit wording about who may approve and send; header buttons open New template and, for owners, the brand library dialog. Four summary tiles (approved, waiting, not yet approved, owner-only sent count) only link to sections that exist. Outbound-not-configured, imported counts (partial failures as alerts), read failures and role fallback each have their own plain notice; read failures hide counts/lists so nothing looks empty by mistake.
- **Needs your review (owner):** compact cards ordered oldest first with use case, revision, author role, submitted date, the change note, the plain impact sentence, field/custom/sign-in counts, and one primary "Compare and review" action. When nothing waits, the section says so. When revisions failed to load, it says the waiting list is hidden rather than none.
- **Approved templates:** filter chips per use case with counts, a search form over name, subject and wording, a visible "Showing X of Y" line, and "Clear filter". Cards show use case, approval/version chip, template name, one "Next:" step, sample subject rendered with sample values, field chips (custom and sign-in marked), waiting-revision context, updated date, and actions: Preview, owner Review revision, and Propose revision (hidden while a revision is already waiting). Cards have `#template-<id>` anchors for landing after a decision.
- **Awaiting a decision or rejected:** cards show author, status, next step, rejection reason, change note and fields, with Read, owner Review (for waiting revisions) and Revise and resubmit (owner or author, matching the database rule for never-approved drafts).
- **How approval works:** four short bullets state the rules, the queue path, template version recording and delivery states. The brand library no longer appears inline.
- **Refresh and dialogs:** `RefreshWorkspace` refreshes every 60 seconds and when the tab becomes visible.

### URL-backed dialogs (`web/app/templates/dialog-shell.tsx`, `dialogs.tsx`)

- `TemplateDialog` is a native `<dialog>` opened with `showModal()` for focus trap, Escape and backdrop close; it locks background scroll, captures the trigger before opening, restores focus on unmount when the trigger still exists, and labels itself with the dialog heading.
- **Read dialog (`panel=read`):** sample preview with copy button and status, plain next step, waiting-revision callout (owner link to review), approval record with approver role and date, raw template text and field report in a disclosure, revision history with status chips ("Sending now" on the live version), owner-only recent sends with recipient, version, queue status, delivery state, date and failure reason, plus Propose revision, Open Today review tasks (owner) and Close.
- **Compare dialog (`panel=compare&revision=N`):** change note, author and plain impact; field chips with a sign-in field warning; approved copy next to the proposed revision, with the line-change list marked `+`/`−`/space and labelled for screen readers; then the review form. Owner-only, and it explains when a revision is missing, no longer waiting, or the wording failed to load.
- **Revise dialog (`panel=revise`):** prefilled from the latest visible revision; explains what approval does and whether a pending revision already blocks a new one (with an owner link to review it).
- **New dialog (`panel=new`)** and **brand library dialog (`panel=library`):** see the forms section. The brand library has a summary line (`48 branded emails · 27 PDF masters · 27 studio emails · 21 system reference messages`), import status and a button that names how many studio emails are missing, group chips with counts, search, and per-entry chips and links (Fill in for studio emails only, Email, Sample, PDF master) opening in a new tab with accessible labels. System notices are labelled reference-only.
- Closing any dialog pushes the filtered `/templates` URL without dialog parameters, keeping filter, search and scroll position; opening dialogs uses `Link` with `scroll={false}` so Back and forward reopen the same view.

### Forms (`web/app/templates/forms.tsx`) and actions (`web/app/templates/actions.ts`)

- `TemplateEditorForm` uses `useActionState` so failed saves keep input and show the server error inline. It checks subject/body/name/note lengths, invalid merge tokens, more than 20 fields and sign-in fields live, disables submit with a clear reason, and shows a live sample preview beside the fields.
- `ReviewForm` requires a rejection reason of at least 3 characters and a note under 800 characters before submitting; the server repeats both checks. `submitTemplateAction` and `reviewTemplateAction` return inline errors, keep the current filter on success, revalidate `/templates` (and `/` and `/work` after a review) and land on `#template-<id>`. The plain `createTemplate` action stays for the fill-in composer.
- `reviewTemplateAction` keeps the owner-only check, calls the existing `studio_review_email_template` RPC, keeps `recordApproval` for approvals, and never sends email. `importLibraryTemplates` revalidates `/templates` and `/`; `queueTemplateEmail` is unchanged apart from revalidating `/templates` and still only queues through `studio_queue_template_mail`, which starts the existing approved-mail worker immediately.

### Today send form (`web/app/template-email-form.tsx`)

- Keeps the same props and `queueTemplateEmail` action. Templates are grouped by use case in `<optgroup>` with name, approved version and field count; a note states that only approved versions appear, names the version being used, says that switching clears fields, and says the queue records the version.
- Missing fields are named in a status line and highlighted in the shared `TemplateMessagePreview`; custom fields are labelled; sign-in fields show an alert explaining why the template cannot send. The confirmation checkbox still re-keys with template, recipient and values, and the button stays disabled until every fillable field is filled with no sign-in field present.

### Fill-in composer (`web/app/templates/fill/composer.tsx`)

- The email preview now renders through `templatePreviewParts`, highlighting missing fields as `<mark>` with a status line explaining the highlights. Existing PDF filling, filing and sending behavior is unchanged.

### Styles (`web/app/templates/templates.module.css`)

- New module only; shared stylesheets were not edited. Native dialog layout, compare columns, diff list, exact preview, missing-token mark, library list, filter chips, tiles and cards; wraps long words, stacks compare/form columns below 760 px, and raises action/link targets to 44 px on phones.

## 3. Files and migrations added/changed

- Added `web/app/templates/templates.module.css`, `web/app/templates/dialog-shell.tsx`, `web/app/templates/message-preview.tsx`, `web/app/templates/forms.tsx`, `web/app/templates/dialogs.tsx`.
- Rewritten `web/app/templates/page.tsx`, `web/app/templates/view.tsx`, `web/app/templates/actions.ts`.
- Edited `web/app/template-email-form.tsx`, `web/app/templates/fill/composer.tsx`, `web/lib/email-template.ts`, `web/lib/template-fields.ts`, `web/lib/studio-library.ts`.
- Tests: extended `web/tests/email-template.test.ts`.
- No migration added or changed; no new dependencies; `web/README.md`, shared CSS, `shell.tsx`, `app-nav.ts` and `web/tests/security.test.ts` were not edited.

## 4. Cross-area notes (for the orchestrator)

- Deep links are ready for other areas: `/templates?use_case=payment#templates-library`, `/templates?use_case=quote#templates-library`, `/templates?use_case=enquiry_reply#templates-library`, `/templates?use_case=handover#templates-library`, `/templates?use_case=consultation#templates-library`, `/templates?use_case=project_update#templates-library`, and `/templates?template=<id>&panel=read` for one approved template. Follow-ups already links to `/templates#templates-library`, which still works; Questions, Enquiries and Customers can point to the matching use case with the same contract.
- `/templates/fill/[key]` and `/templates/library` remain owner-only, as do importing the library and all review decisions. Staff may create templates and propose revisions, matching the existing RPCs and `security.test.ts` behaviour; the page now states that split plainly.
- Author labels use `studio_owner_member_list` (owner only). Staff see only approved templates and their own drafts through RLS, and never receive outbox reads or member roles.

## 5. Verification

Run from `.worktrees/15-templates/web`:

- `node --experimental-strip-types --test tests/email-template.test.ts tests/template-fields.test.ts tests/brand.test.ts tests/studio-library.test.ts` — 24 tests, 24 pass, 0 fail. New tests cover field reports, sample values and preview parts, line diff (including caps and first versions), next steps, author labels, filtering, URL parsing and round-trips, brand library grouping/counts/imports, recent sends, and source guards for owner-only review, reject-reason rule, queue-only sending and the shared Today preview.
- `npm run typecheck` — pass.
- `node --experimental-strip-types --test --test-name-pattern="email templates need owner approval" tests/security.test.ts` — 1 test, 1 pass (existing RLS, approval, revision and queue rules still hold).
- `npm run db:check` was not needed (no migration added or changed).
- `npm run build` was not run in the worktree by lead instruction (parallel agents share resources); the lead runs the combined production build after merging.
- Full `npm test` was not run in the worktree (shared `security.test.ts` left untouched); the lead runs the full suite after merging.

## 6. What could not be checked

- No browser or visual pass: `/templates` requires a configured Supabase session and there is no Templates sample view; the worktree has no `.env.local`, so the dev server could not show the live route. Dialog focus order/restore, Escape and backdrop close, keyboard traversal, mobile layout at 390 px, copy-button fallback and native dialog rendering were checked by code review, typecheck and tests only.
- No live Supabase round trip for create, revise, approve, reject, import, copy, filter/search navigation or reading recent sends; the server actions are typechecked and the underlying RPCs are covered by the existing security test.
- The fill-in composer's new preview highlight and the Today send form's shared preview were not viewed in a browser; their logic is covered by pure tests and typecheck.
- The exact wording of imported author-role fallback when `studio_owner_member_list` is unavailable was not exercised live.

## 7. Suggested `web/README.md` updates

In **Email templates**, replace the existing section with:

> The **Templates** tab holds reusable email text by use case: enquiry reply, consultation booking, quote, project update, payment, handover and general messages. A template has a name, a use case, a subject and a message. Field names in double braces, such as `{{client_name}}`, become inputs when someone sends from the template.
>
> - **Templates** groups approved versions by use case with filter chips and search, and each card carries one plain next step: ready to send from Today, a revision waiting for the owner, or waiting for approval. Cards show the sample subject, field chips (custom fields and sign-in fields are marked), updated date and whether the approved version can send.
> - **Preview** opens an accessible, URL-backed dialog (`?template=<id>&panel=read`) with the exact sample preview, a copy button, the approval record, revision history and, for owners, recent sends from that template with queue status, delivery state and failure reason. Closing returns to the same filter and position.
> - A new template or revision starts as **needs review**. Staff can draft a template or propose a revision; only the owner approves or rejects it, and only an approved version can send. A revision waits while the approved copy stays in use. Each change keeps its note, author and approval record.
> - **Needs your review** (owner) lists waiting revisions oldest first with the author, change note and a plain impact sentence. **Compare and review** (`?panel=compare&revision=N`) shows the approved copy next to the proposed revision, a line-by-line change list and field warnings. Approve makes that revision the version that sends; reject needs a reason of 3 to 400 characters and keeps the previous approved copy in use.
> - Open a task on Today and choose **Send from a template**. Templates are grouped by use case with their approved version. Fill the recipient and fields; missing fields are named and highlighted in the exact preview. A template that uses a sign-in field managed by authentication cannot send. The owner confirms the exact message, and the queue records the template version.
> - Template email uses the existing approved-email queue and Resend sender. The exact-message approval, retry lease and idempotency key still apply.
> - The **Brand library** button (owner only) opens a searchable dialog of all 48 branded emails and 27 PDF masters, grouped into Documents (27 studio emails), Account access (6), Security (7) and Desk notifications (8). Owners can import the remaining studio emails as approved templates; the 21 account, security and Desk notices stay reference only. Fill-in pages remain owner-only at `/templates/fill/[key]`, with branded previews at `/templates/library`.
>
> Templates live in the Studio Desk database, not GitHub. The fields are filled at send time; the stored template keeps its field names. Other areas can deep-link to `/templates?use_case=<use-case>#templates-library` or open one approved template with `/templates?template=<id>&panel=read`. No new migration is required for this area.
