# Area review 14: Knowledge

Route: `/knowledge`. Every signed-in member can read approved documents and add documents or revisions; only the owner (MFA-verified) approves or rejects. Date: 30 December 2026.

## 1. Audit findings

- **Review cards were long and hid the decision.** Each waiting revision showed the full proposed text in a collapsed `<details>` and two submit buttons inside a form with an optional "Review note" for both approve and reject. There was no side-by-side comparison against the approved copy, no author, no plain statement of what would change for agents, and a rejection could be submitted with no reason.
- **No URL state or dialogs.** Reading a document, proposing a revision, adding a document, asking Pat Mabaq and reviewing a draft were all inline `<details>` forms. Nothing survived refresh or Back, deep links could not open a record, and closing a form left the reader wherever the expansion pushed them.
- **"What agents use" was not explicit.** The page listed approved documents, but never said which topics had no approved reference. A workspace with no approved terms or policy looked finished, even though agents had no approved reference for those topics.
- **Empty and error states could look the same.** The page folded three separate read errors (documents, revisions, writer jobs) into one `unavailable` flag and still rendered "No approved documents yet" and "No open writing jobs" when the reads had failed. There was no sign that a list was capped.
- **A pending revision blocked the revision form silently.** The approved card always offered "Add a revision"; submitting it while another revision waited failed in the database and returned a generic "The change could not be saved".
- **Provenance and writer jobs were thin.** Documents did not show where they came from (decision task, question gap, writer draft). Writer jobs showed a 240-character snippet of the request and a raw draft in `<pre>` with no source-task link and no single place to read the job and save the draft. The Questions knowledge-gap link pointed at the approved list rather than the document request.
- **Revision history labels were raw.** Status text used `replace('_', ' ')`, so a waiting revision read "needs review", and there was no explicit line saying a newer approved version replaced the old one.
- **Authors were invisible.** `submitted_by` and `approved_by` were loaded but never shown. The page could not say who submitted a revision or who approved it.

## 2. What changed and new ideas

### Pure helpers (`web/lib/knowledge.ts`)

Existing exports keep their signatures and behaviour (`documentKinds`, `documentStatuses`, `isDocumentKind`, `revisionsFor`, `approvedBody`, `pendingRevision`, `knowledgeDate`). Added:

- **Approved copy and revision labels:** `approvedRevision`, `revisionStatuses`, `revisionHeading` ("New document · revision 1" or "Revision N · replaces version V"), `KnowledgeDocument`/`DocumentRevision`/`WriterDraft`/`SourceTaskSummary` types.
- **Topic coverage:** `knowledgeCoverage` returns one row per document kind with approved count, waiting count, a state (`covered`, `awaiting`, `missing`) and a plain sentence naming a topic that has no approved reference. `knowledgeCounts` totals approved, waiting, pending, covered and uncovered topics.
- **One next step per document and role:** `documentNextStep` covers approved with and without a waiting revision, a new document waiting for approval, and a rejected document, and keeps its text specific to owner and staff.
- **Review impact:** `reviewImpact` says what an approval adds or replaces, what stays blocked until the owner decides, and the exact approve button label. `reviewReasonProblem` requires a rejection reason of 3 to 800 characters and keeps approval notes optional.
- **Authors, excerpts and provenance:** `authorLabel` ("You", the member email when resolved, or "Studio team"), `knowledgeExcerpt` (one-line bounded preview), `documentOrigin` (decision task, knowledge-gap request, writer job, or direct addition, with a Today task link).
- **Writer jobs:** `writerStatusLabels`, `writerJobBody`, `writerSourceTask`, `writerOrigin` (question gap, decision task, direct request), `writerDocumentTitle`, `writerDocumentKind`, `writerNextStep`.
- **URL state:** `knowledgePanels`, `isKnowledgePanel`, `knowledgeHref` for `/knowledge?document=…&panel=…`, `?writer=…&panel=writer`, `?panel=add|ask` and notices with anchors.

### Database (`web/supabase/migrations/20261230120000_knowledge_review_guard.sql`)

- `studio_private.review_document` now refuses a rejection without a real reason (3 to 800 characters after trimming). Approvals keep the note optional. The trimmed note is stored on the revision and document, and empty notes are stored as null.
- `studio_create_document` and `studio_revise_document` now refuse a body that contains only whitespace (spaces, tabs or newlines), while keeping the 20,000-character limit.
- Function signatures, grants and the owner + MFA (`aal2`) check stay the same. Existing rows are unaffected.

### Page (`web/app/knowledge/page.tsx`)

- Documents and revisions are read in stable keyset-like pages (up to 1,000 documents and 2,000 revisions) with separate error and truncation flags instead of one combined `unavailable` boolean.
- Writer jobs load the 20 newest open Iris jobs with an exact total, so the page can say when older jobs exist. Referenced source tasks (`source_task` on documents and the `Source task <id>` line in forwarded jobs) are loaded for provenance links.
- Author names are resolved once through the Auth admin list (bounded) and fall back to "Studio team" if that lookup is unavailable.

### View (`web/app/knowledge/view.tsx` and `web/app/knowledge/knowledge.module.css`)

- **Separate cards for each stage:** reference coverage ("What agents can use") with five topic tiles; "Needs your review" (owner) with compact cards showing title, kind, revision heading, author, date, change note, what it affects, what is blocked and a short excerpt; "Approved for general use" with in-use version, approval date, a plain line when a newer version replaced the old copy, waiting-revision status, provenance and excerpt; "Awaiting a decision or rejected" (rejected documents for the owner; own waiting or rejected documents for staff); "Writer jobs"; and "Add a document".
- **Accessible native dialogs with URL state:** Read (full text, proposed revision, revision history, provenance), Approve… (side-by-side comparison, optional note, impact summary), Reject… (required reason, side-by-side comparison, impact summary), Propose a revision (prefilled with the approved copy; blocked with a plain explanation when a revision already waits), Add a document, Ask Pat Mabaq, and Writer job (full request, full draft, source task link and a prefilled "Save as review document" form).
- Dialogs open with `showModal`, close on Escape or backdrop, lock page scroll, restore focus to the button that opened them, sync with Back/Forward and `popstate`, and use `replaceState` when switching panels inside a dialog so closing returns to the list. Deep links (`?document=<id>&panel=read|approve|reject|revise`, `?panel=add|ask`, `?writer=<id>&panel=writer`) open the right dialog; a missing record shows a plain alert.
- Decisions return to the document anchor (`#knowledge-<id>`), keeping the list position; a notice confirms whether the approved copy changed or stayed in use.
- **Errors are never shown as empty:** failed document, revision and writer reads each show an alert and keep counts as "Unavailable"; "Nothing is waiting" and "No approved documents" only appear after a successful read. Truncated lists say so.
- **Writer job actions:** open a job to read the full request and draft, jump to the source task in Today, open customer questions (owner), and save the draft as a needs-review document in one step. Status labels are plain words (Queued, Writing, Draft ready, Needs attention).
- **Staff note:** staff are told they can read and submit but only the owner approves, matching the server rules.

### Server actions (`web/app/knowledge/actions.ts`)

- `reviewDocument` checks owner, validates the decision and revision, enforces the rejection reason with the shared helper, records the approval memory for non-project documents after approval, revalidates `/knowledge` and redirects back to the document anchor.
- `createDocument` and `reviseDocument` trim and bound inputs, reject whitespace-only text, detect an existing waiting revision and redirect with a plain "pending" notice, revalidate, and return to the created/updated document anchor.
- `askDocumentationWriter` and `forwardDecision` validate, start the writer immediately, revalidate and land on the new writer job dialog (`panel=writer&writer=<id>#knowledge-writer`).

### Cross-area integration

- The Questions knowledge-gap panel links "Open Knowledge" to `/knowledge?panel=ask#knowledge-writer`, so the owner lands on the document request dialog. The Ask form reminds the writer not to include customer names or email addresses.
- Document and writer cards link to their source task in Today (`/?task=<id>#review`), and writer jobs created from a knowledge gap link to `/questions` for the owner.

## 3. Shared-file edits

- `web/app/questions/review-dialog.tsx`: two "Open Knowledge" links changed from `/knowledge#knowledge-approved` to `/knowledge?panel=ask#knowledge-writer` so a knowledge gap opens the request dialog. No logic changed.
- No edits to `studio.css`, `business-loop.css`, `daybook/app.css`, `shell.tsx`, `app-nav.ts`, `README.md` or `web/tests/security.test.ts`.

## 4. New ideas not built

- Draft-body diff highlighting (word-level changes). The comparison shows the full approved and proposed texts side by side; a word diff would need a new dependency.
- Expiring or scheduled approval reminders for revisions that wait more than a set number of days.
- Per-topic owner targets ("we should have a contract template") beyond the five fixed document kinds.

## 5. Checks run

- `npm run typecheck` — pass.
- `node --experimental-strip-types --test tests/knowledge.test.ts` — 11 tests, 11 pass (helpers, coverage, next steps, review impact, reject reason, excerpts, provenance, writer jobs, URL state, static action/migration guards).
- `node --experimental-strip-types --test tests/knowledge-db.test.ts` — 1 PGlite test, pass (all 162 migrations apply; MFA gate; whitespace body refused; staff cannot approve or revise another member's draft; rejection needs a reason and keeps the approved copy in use; approval makes the new revision searchable at once; only one revision can wait; replacement marks the old revision superseded; RLS hides drafts from other staff and anon; service search works).
- `npm run db:check` — migrations test pass (1 pass).
- `node --experimental-strip-types --test --test-name-pattern="company documents stay hidden" tests/security.test.ts` — 1 test, 1 pass (existing owner/MFA/visibility rules still hold with the new migration).
- Production build not run in this worktree (lead runs the combined build after merging six area branches on shared hardware).

## 6. What could not be checked

- No browser or visual pass: `/knowledge` is sign-in protected and this worktree has no `.env.local` or Supabase session, and there is no `/preview` sample view for Knowledge. Dialog focus trap/return, Escape and backdrop close, Back/Forward behaviour, `aria-labelledby` wiring, responsive layout at 320/390/1440 px and line-clamped previews were checked by code review, typecheck and tests only.
- No live Supabase round trip: real approval, revision, writer request, author-name lookup, pagination and the Questions deep link were not exercised against staging. The database rules and owner/MFA boundaries are covered by the PGlite test and the existing security test; the server actions are typechecked.
- Author emails are resolved through one Auth admin list request (up to 200 users). A workspace larger than 200 accounts shows "Studio team" for authors not on that page.
- The writer section shows the 20 newest open jobs; older open jobs are counted and stay visible in Today.

## 7. Suggested `web/README.md` updates

In **Company knowledge and documentation**, after the bullet list, add:

> `/knowledge` groups the library into reference coverage for each document topic, **Needs your review** (owner), **Approved for general use**, **Awaiting a decision or rejected**, writer jobs and **Add a document**. Coverage names every topic that has no approved document, so an empty topic is never shown as covered. Each document card says the one next step for the role and carries buttons for Read, Approve, Reject and Propose a revision. Reading, approving (side by side with the approved copy), rejecting with a required reason, proposing a revision, adding a document, asking Pat Mabaq and opening a writer job all happen in accessible URL-backed dialogs (`?document=<id>&panel=read|approve|reject|revise`, `?panel=add|ask`, `?writer=<id>&panel=writer`); closing returns to the same card and deep links open the same dialog. Decisions return to `#knowledge-<id>` with a clear notice. A rejection needs a reason of 3 to 800 characters, and a document or revision body cannot be only whitespace; both rules are enforced in the database (`20261230120000_knowledge_review_guard.sql`). Each approved document shows its in-use version, when a newer version replaced the old one, its revision history with authors and approval notes, and a provenance link to the decision task, question gap or writer job it came from. The Questions knowledge-gap panel opens `/knowledge?panel=ask#knowledge-writer`, and writer jobs show the full request and draft with a prefilled form to save the draft as a needs-review document.
