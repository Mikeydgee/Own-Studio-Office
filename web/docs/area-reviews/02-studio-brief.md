# 02 · Studio brief — audit and improvements

Route: `/brief` (owner only). Preview: `/preview?view=brief` (and `&open=…`). Date: 29 December 2026.

## 1. Audit findings

- **Counts had no records behind them.** Questions waiting, follow-ups due, work finished, emails sent, questions answered, live campaigns, website ideas and follow-ups ahead were plain numbers. Seeing who or what was behind a figure meant leaving the brief.
- **Lists were incomplete.** Waiting enquiries were cut to five, leads ahead to six, and `leadsAhead.length` was shown as the week-ahead count even when more leads existed. Questions answered/emailed and follow-ups contacted were counted but never shown anywhere.
- **"Where to step in" was a summary, not a work list.** Waiting questions, follow-ups due and website ideas appeared as generic counts without names, due dates, why the item was there, or who could act. Only links to other pages existed.
- **Email was queued in one click with no preview.** "Email me this brief" posted straight away without showing the recipient, subject or exact body. When owner email was not configured there was a note, but there was no way to read what would have been sent.
- **No action without leaving the page.** Replying to a waiting question or sending a follow-up message required a trip to Questions or Follow-ups. There were no modals, drawers or URL state for an open item; refresh or Back always returned to the top of the brief.
- **"Nothing is slipping" could be wrong.** A failed table left counts at zero and the brief still showed the calm "Nothing is slipping" state. A failed pipeline read would also mark every enquiry as waiting. A missing or unavailable enquiry feed looked similar to a quiet week.
- **Email did not protect against incomplete data.** The manual brief queue did not refuse to queue when some records failed to load, while the Monday worker already did.
- **Long content and layout.** Watch items used summary prose; long question titles had no clamp in a card layout. Records were not labelled as owner-only work.
- **Owner vs staff.** The page is owner-gated on the server. All actions on it (queueing the brief, approving a question answer/reply, queueing a follow-up message) are owner-only and now say so on every record and card.

## 2. What changed and new ideas

### Data layer (`web/lib/brief.ts`)
- Added the exact record lists behind every figure and mini-stat while keeping every existing count, `briefPayload` and the Monday worker unchanged:
  - `newEnquiries` and `waitingEnquiries` (all waiting, no five-item cut) with pipeline status and waiting flag.
  - `waitingQuestions`, `answeredQuestions`, `emailedQuestions`.
  - `dueFollowups`, `contactedFollowups`, `followupsAheadList`.
  - `openLeadsList` (all open leads, sorted by next date), complete `leadsAhead` (no six-item cut), `won`, `lost`.
  - `liveCampaignsList`, `siteIdeasList` (mapped to readable titles via `siteChecks`), `completedTasks`, `sentEmails`.
- Every count is now derived from its list, so counts and lists always match.
- Added `unavailableKeys` per data source. A failed table marks only its own sections; a failed pipeline read marks waiting status as unknown instead of marking all enquiries as waiting.
- Added `briefFocusStep`: turns the focus line into one card with what needs you, why it matters, and the single next step (question → follow-up → waiting enquiry → lost lead → calm).
- Added `briefSiteIdea` to map website checks to title, category, action and evidence, keeping unknown checks visible.

### Page and interactions (`web/app/brief/`)
- **Focus card:** focus line, one plain-English "why" sentence, at most three short bullets, and one primary next-step button (opens the reply composer, message composer or the right page). Nothing is waiting and missing data are now different states.
- **Figures:** each of the four figures is a button that opens a records modal; when a source failed the value shows `—` with a plain warning instead of a misleading zero.
- **Wins and finished work:** won rows now have a primary "Open" link. The mini-row is a set of record buttons: finished work, emails sent, questions answered, replies emailed, follow-ups contacted. Each opens the exact records with one primary action per record.
- **Where to step in:** named cards for waiting questions (up to 3, with **Reply** and a link to Questions), due follow-ups (up to 3, with **Write message**), waiting enquiries, lost leads and website ideas, each with why/who/due date and an "Owner only" tag. "View all N" opens the full record list. The empty state distinguishes "Nothing is slipping" from "Some records could not be loaded".
- **Week ahead:** the three cards are buttons that open follow-ups ahead, leads ahead and live campaigns records. Leads list shows up to six in place with "View all" for the rest.
- **Reply to a question modal:** shows the full question, public wording field, answer/email body, recipient, subject, "email this exact answer" and an approval checkbox. It posts to a new owner-only server action that calls the existing `studio_answer_question_reply` function. Public wording still rejects email addresses; nothing sends directly.
- **Follow-up message modal:** suggested draft, exact recipient/subject/body editable, approval checkbox, and a note when no email is on record. It posts to a new owner-only server action using the existing follow-up queue (`getFollowupRepository().queueMessage` / `studio_queue_followup_message`).
- **Website idea modal:** evidence, what to change, state, last seen date and a link to own.site.
- **Email preview modal:** shows the exact owner email (same copy and Desk link logic as the notification worker) with recipient, subject and body. Queueing requires ticking the approval box and is refused when owner email is not connected or records are incomplete. It still inserts only one `studio_notifications` row of kind `weekly_brief`.
- **URL state and accessibility:** open modal/item is kept in `?open=` (for example `?open=email`, `?open=group:customers-waiting`, `?open=question:<id>`, `?open=followup:<id>`, `?open=idea:<code>`). Refresh and shared links reopen the same modal; Back/Escape/backdrop/Close return to the same page position. Dialogs use `role="dialog"`, `aria-modal`, labelled titles, initial focus, focus restore, Escape close and a Tab trap.
- **New CSS** lives in `web/app/brief/brief.module.css` and reuses existing global tokens/classes; no shared stylesheet was edited.

### Server actions (`web/app/brief/actions.ts`)
- `emailBrief(form)` now requires `confirmed=yes` and refuses while `brief.unavailable` is true.
- `replyQuestion(form)`: owner check via `requireMember`, validates id, answer, public wording (no email address), subject and confirmation, then calls the existing owner-only RPC.
- `queueFollowupMessage(form)`: owner check, validates follow-up id, recipient, subject, body and confirmation, then queues through the existing follow-up repository/RPC.
- All actions call `revalidatePath('/brief')` and redirect with a plain notice. No direct email send path was added and no database migration was needed.

## 3. Files and migrations added/changed

- `web/lib/brief.ts` — enhanced types, record loaders, `briefFocusStep`, `briefSiteIdea`, `unavailableKeys`.
- `web/app/brief/actions.ts` — confirmation + incomplete guard for email, new owner-only question reply and follow-up message actions.
- `web/app/brief/email-preview.ts` (new) — builds the exact owner email preview from `ownerNoticeCopy` and `briefPayload`.
- `web/app/brief/view.tsx` — interactive client view (records modals, reply/message/idea/email modals, URL state, focus handling).
- `web/app/brief/brief.module.css` (new) — styles for new cards, record rows and modals.
- `web/app/brief/page.tsx` — loads the brief, focus step, email preview and `?open` state.
- `web/tests/brief.test.ts` — extended fixture plus tests for focus step, site idea mapping, record/count consistency with a fake Supabase client, per-source failure states and unconfigured feed.
- `web/docs/area-reviews/02-studio-brief.md` (this file).
- Migrations: none. No schema or policy change was needed.

## 4. Shared-file edits

- `web/app/preview/page.tsx` — minimal localized edits: imported `briefEmailPreview` and `briefFocusStep`, added `Followup` type import, expanded `sampleBrief` with record lists/fields, added `open?: string` to `searchParams` type, and passed `focusStep`, `emailPreview`, `openItem` and `preview` to `BriefView`. Other streams also touch this file; expect easy-to-resolve conflicts in the import block, the `sampleBrief` fixture and the `<BriefView … />` line.
- No edits to `web/app/studio.css`, `web/app/business-loop.css`, `web/app/shell.tsx`, `web/app/layout.tsx`, `web/README.md`, `web/lib/growth.ts` or any other area's files.

## 5. Verification

Run in `web/` inside the `02-studio-brief` worktree:

- `npm run typecheck` — pass (exit 0).
- `node --experimental-strip-types --test tests/brief.test.ts` — 9 tests, 9 pass, 0 fail.
- `npm run build` — pass (exit 0); all routes compiled.
- Dev smoke check with `STUDIO_DEMO_ENABLED=true PORT=3412 npm run dev` (then stopped):
  - `GET /preview?view=brief` → 200; focus heading, figures, watch cards, week cards and "Owner email is not connected" note render.
  - `GET /preview?view=brief&open=email` → 200; dialog renders with recipient/subject/exact message preview.
  - `GET /preview?view=brief&open=group:customers-waiting` → 200; dialog renders waiting question and follow-up records with primary actions.
  - `GET /preview?view=brief&open=question:70000000-0000-4000-8000-000000000001` → 200; dialog renders in sample mode.
  - `GET /preview?view=brief&open=followup:60000000-0000-4000-8000-000000000001` → 200; dialog renders with suggested sample message.
  - `GET /preview?view=brief&open=idea:seo_description` → 200; dialog renders "What the check found".

## 6. What could not be checked

- No live Supabase session was available in the worktree, so `/brief` behind sign-in, the three write actions against the real database (queueing the brief, approving a question reply, queueing a follow-up message) and `/preview` auth-off behaviour were verified by code, typecheck, unit tests and build only.
- No interactive browser click-through was done (only server-rendered HTML responses from curl); modal focus/keyboard behaviour and responsive layout were reviewed in code, not visually.
- Real email delivery was not exercised (unchanged path; the worker still sends the `studio_notifications` row).
- Deep links to other areas use URL params (`/questions?question=<id>#waiting`, `/follow-ups?followup=<id>#due|#upcoming|#contacted`, `/growth?lead` not used — plain `#pipeline`) that those area pages do not yet read; the base routes and anchors work today. The Questions and Follow-ups streams can add record-level filtering for these params.

## 7. Suggested `web/README.md` updates

In "The business loop", replace the Studio brief paragraph with something like:

> The owner-only **Studio brief** at `/brief` is the Monday read. It counts new enquiries, questions waiting, follow-ups due, work won and lost, finished work, sent email and the next seven days. Every figure and watch item opens the exact records behind it, with one primary action per record: reply to a waiting question, send a reviewable follow-up message, open an enquiry, read a lost-lead lesson, inspect a website idea or open a lead/campaign in Growth. The focus card names the one next step. **Preview & email brief** shows the exact recipient, subject and message before queueing; the brief is queued only through the existing `studio_notifications` path (kind `weekly_brief`) and refused when owner email is not connected or records could not be loaded. Missing data is shown as missing, never as a clear week. The dialog state lives in `?open=` so refresh and Back keep your place. The worker still queues one brief each Monday morning; on the Hobby plan, call the worker from an external scheduler. It never sends without the same exact-message approval as every other email.

Also note in that section: question replies and follow-up messages can now be approved directly from the Studio brief through the same owner-only question function and follow-up queue; no new migration is required.
