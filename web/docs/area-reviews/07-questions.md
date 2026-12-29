# 07 · Questions — area review

Routes: `/questions` (owner only) and the public `/answers` page. Preview: `/preview?view=questions`. Date: 29 December 2026.

## 1. Audit findings

- **Editing was on the list, not in one focused place.** Every waiting question rendered a large two-column draft form inline with the public wording, email subject, email toggle and answer all open at once. Reading the list and checking one question were mixed together.
- **The source of a suggested reply was hidden.** "Based on Fees and payment and a past answer" gave titles only. There was no evidence excerpt, document id, kind or version, and no indication that the suggestion was a draft that had not been sent beyond a small badge.
- **No "what this needs" summary.** Wording, privacy and email decisions were scattered across helper text. Nothing flagged when approved Knowledge did not cover the question, and nothing told the owner whether a Knowledge document or Iris could close the gap.
- **Privacy handling was passive.** The server rejected an email address in the public wording, but the owner only learned after submitting, and pre-filling the public wording from a question that contained an email address left the failure to the server round trip.
- **Answered questions had no drawer.** Long answers were clamped to five lines with no way to read the full public wording, the exact email state (queued, sent, needs attention), copy a public link, or see a closed/skipped question again. Skipped questions disappeared from the page.
- **No email preview before approval.** The email subject and "send" checkbox were visible, but the exact recipient, subject and body that would be queued were not shown together before approval, and validation failures redirected with a generic notice and lost typed edits.
- **Adding a question was buried in a disclosure.** The form sat in a collapsed `<details>` at the bottom of the first panel, with no URL state and no way to reopen it after an error.
- **No record deep links.** There was no `?question=<id>` state, so the Studio brief's links to a waiting question could not open it, and refresh/Back did not restore an open review.
- **Answers for staff/owner separation.** `/questions` stays owner-only on the server (non-owners redirect to `/?notice=denied`). Suggestions never send mail or publish without explicit owner approval.

## 2. What changed and new ideas

### Suggestion provenance and checks (`web/lib/questions.ts`)
- `suggestAnswer` now returns `evidence` (Knowledge document id, title, kind, version and an excerpt, or the earlier approved answer that matched), `knowledgeCovered`, `knowledgeSources` and `pastSource`, while keeping `text`, `sources` and `matched`. Suggestions still use only approved Knowledge and earlier approved answers and never invent policy.
- `questionCheck` produces the checklist for one question: wording check, privacy check (pass, email stripped from the original, or blocked email address), email reply availability, and approved Knowledge gap. It returns one plain next step.
- `questionEmailPreview` builds the exact recipient, subject and body that approval would queue, and explains why email cannot be queued (no address, email turned off, privacy failure, missing subject/body).
- `replyStateView` turns the reply state into a label, detail, next step and link to the email queue on Today (`queued`, `sent`, `needs attention`, `not sent`, `no email`).
- Added `publicAnswerHref`, `answeredThisMonth`/`emailedThisMonth` using Europe/London months, and `questionSources` labels.

### Data loading (`web/lib/question-data.ts`)
- Added `loadDraftKnowledgeState` which returns approved Knowledge notes with id, kind and version and an honest `unavailable` flag. `loadDraftKnowledge` still returns the notes for the preview.
- Demo knowledge facts now carry ids, kinds and revisions so preview provenance matches live behaviour. Demo add/answer/skip helpers are used by the preview actions.

### Questions page (`web/app/questions/`)
- `view.tsx` is now a client view with compact waiting cards (category, waiting badge, question, asker link to the customer record, source, date, email), a "Next step" line, "what this needs" chips and a shortened suggested draft marked **Not sent**. Each card's primary action is **Review and approve**, which opens a review dialog.
- Published answers appear as compact cards with category, public tag, reply state pill (`Email queued`, `Email sent`, `Needs attention`, `Not emailed`, `No email address`), asker link, **Open answer** and a direct link to the public answer anchor on `/answers`. Closed questions ("No answer needed") stay readable in their own section.
- `review-dialog.tsx` is an accessible native `<dialog>` showing the customer question, "What this needs" checklist, draft provenance with evidence excerpts, editable public wording with a live privacy check (blocks an email address inline and warns when one was stripped from the original), editable answer, the exact customer email preview with recipient/subject/body, an email toggle, and one primary action: **Approve, send and publish** or **Approve and publish**. Errors keep typed values.
- When approved Knowledge does not cover the question, the dialog says so and offers **Ask Iris to draft a document** (an owner-only task for Iris, matching the Knowledge page writer request) alongside a link to Knowledge. When Knowledge cannot be loaded the wording check says so instead of claiming a gap.
- `answered-dialog.tsx` shows the full public question and answer, facts, reply state and next step, a link to the public answer (`/answers#answer-<id>`), and **Copy public link**. Skipped questions show their closed state.
- `add-dialog.tsx` opens the add-question form in a URL-backed dialog (`?add=1`) and keeps typed values on validation errors.
- URL state: `?question=<id>` opens the matching waiting/answered dialog and `?add=1` opens the add dialog. Opening pushes browser history; closing replaces it without scrolling, so Back closes the dialog and closing returns to the same list position. Browser history navigation (`popstate`) keeps the dialogs in sync.
- `dialog-shell.tsx` is a shared accessible native dialog (focus trap via `showModal`, Escape and backdrop close, body scroll lock, focus restored to the trigger on close).
- `actions.ts` keeps all existing owner checks and the existing RPCs (`studio_answer_question_reply`, `studio_skip_question`, `studio_create_question`); the new `requestKnowledgeDocument` action is owner-only and inserts a normal `studio_tasks` row for Iris with no customer details. Demo (preview) actions are unchanged in behaviour and only run when demo mode is enabled. Every successful change revalidates `/questions`, `/answers`, `/preview`, `/brief` and `/`.
- New styles live in `web/app/questions/questions.module.css`; global classes from `studio.css` are reused where they fit. No shared CSS file was edited.

### Public answers (`web/app/answers/`)
- No changes were needed: each answer already renders with the `answer-<id>` anchor used by `publicAnswerHref`, and the page is dynamic and reads approved answers only. Publishing or skipping revalidates `/answers` so changes appear without extra steps.

## 3. Files and migrations added/changed

- `web/lib/questions.ts` — provenance, `questionCheck`, `questionEmailPreview`, `replyStateView`, `publicAnswerHref`, London month counts.
- `web/lib/question-data.ts` — `loadDraftKnowledgeState`, Knowledge provenance fields, demo facts metadata.
- `web/app/questions/page.tsx` — reads `?question` and `?add`, loads Knowledge state, passes `openQuestion`, `addOpen`, `knowledgeUnavailable`.
- `web/app/questions/actions.ts` — `useActionState`-compatible actions with inline errors, owner-only `requestKnowledgeDocument`, revalidation, demo parity.
- `web/app/questions/view.tsx` — new client view with compact cards, next-step chips, answer cards and URL-backed dialogs.
- `web/app/questions/dialog-shell.tsx`, `notice.tsx`, `asker-link.tsx`, `review-dialog.tsx`, `answered-dialog.tsx`, `add-dialog.tsx` — new accessible dialog and card components.
- `web/app/questions/questions.module.css` — new styles scoped to the area.
- `web/app/preview/page.tsx` — minimal localized edit: passes `notice`, `knowledgeUnavailable`, `openQuestion` and `addOpen` to `QuestionsView` and reads `question`/`add` from the sample URL.
- `web/tests/questions.test.ts` — kept all existing tests and added 7 tests for provenance, gaps, checks, privacy, email preview, reply states, public links and London month counts.
- Migrations: none. All reads and writes use existing tables, RLS and security-definer functions; no schema change was needed.
- `web/docs/area-reviews/07-questions.md` — this review.

## 4. Shared-file edits

- `web/app/preview/page.tsx` — only the questions-specific `QuestionsView` call and search-param type were touched (plus no other area's fixtures). Other streams also touch this file; conflicts are trivial to resolve.
- No edits to `studio.css`, `business-loop.css`, `shell.tsx`, `layout.tsx`, `README.md`, `tests/security.test.ts`, `brief`, `knowledge` or any other area's files.

## 5. Verification

Run in `.worktrees/07-questions/web`:

- `npm run typecheck` — pass (exit 0).
- `node --experimental-strip-types --test tests/questions.test.ts` — 15 tests, 15 pass, 0 fail.
- `npm run db:check` — pass (migrations unchanged; 1 test, 1 pass).
- `npm run build` — pass (exit 0); all routes compiled.
- Preview smoke check with `STUDIO_DEMO_ENABLED=true STUDIO_DEMO_QUESTIONS_FILE=/tmp/q-demo-questions.json npx next dev -p 3137` (server stopped afterwards):
  - `GET /preview?view=questions` → 200; waiting cards render with 3 × "Suggested reply", "Not sent", "Review and approve", plus "Already answered".
  - `GET /preview?view=questions&question=50000000-0000-4000-8000-000000000001` → 200; the HTML includes "Review question", "What this needs", "Approved Knowledge" and "Exact email that will be queued".
  - `GET /preview?view=questions&add=1` → 200; the add dialog renders "What did they ask" and "Add a question".
  - No server errors in the dev log.

## 6. What could not be checked

- No live Supabase session or `.env.local` in the worktree, so live `/questions` reads, real writes (answer/skip/add/request Iris), RLS and the worker were not exercised against a real database. They are typechecked, covered by pure tests and reuse the existing RPCs with unchanged security-definer checks.
- No interactive browser click-through: focus return, keyboard order, popstate/Back behaviour, modal stacking and narrow-screen layout were reviewed in code and via server-rendered HTML only.
- Real email delivery through the approved queue was not exercised.

## 7. Suggested `web/README.md` updates

In **Customer questions and public answers**, add:

> The owner-only **Questions** page at `/questions` lists waiting questions with the asker, source, date, the one next step, and chips for wording check, privacy check, email reply and approved Knowledge gaps. **Review and approve** opens an accessible dialog with the customer question, the suggested reply marked **Not sent** with its evidence (approved Knowledge title, version and excerpt, or the earlier approved answer), editable public wording with a live privacy check that blocks email addresses, the answer, and the exact customer email (recipient, subject and body) before approval. **Approve, send and publish** uses the existing `studio_answer_question_reply` function; with no email address it publishes only. When approved Knowledge does not cover a question the dialog says so and offers to ask Iris for a document (owner-only task, no customer details). Answered questions open a detail dialog with the reply state (queued, sent, needs attention), a link to `/answers#answer-<id>`, and a copy-link action; closed questions stay readable. `?question=<id>` and `?add=1` keep dialogs open across refresh and Back, and publishing revalidates `/answers` and the Studio brief. No new migration is required. The public `/answers` page still returns only the public question, answer, topic and answer date.
