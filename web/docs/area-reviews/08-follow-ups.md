# Area review 08: Follow-ups

Route: `/follow-ups` (owner only). Preview: `/preview?view=follow-ups` (demo store at `/tmp/studio-demo-followups.json`). Date: 29 December 2026.

## 1. Audit findings

- **Long prose, not scannable cards.** The page intro was a paragraph, and cards repeated a detail sentence, a generic "why" line and metadata without saying the one next step. People had to infer what to do from the state tag.
- **Where an automatic entry came from was thin.** Every enquiry-based entry said "From a new enquiry", so a quote follow-up, brief follow-up and waiting reply looked identical. A review ask (56 days after a finished project) and the six-week check-in shared the same source tag and lacked a plain explanation of the rule.
- **The named quote was buried in the detail paragraph.** The amount and quote version were present in the text but not visible at a glance.
- **Actions were hidden or took too many clicks.** Write a message opened a `<details>` form under the card, Snooze opened a small nested disclosure, and Close had no confirmation. There was no customer preview and no accessible modal to keep list position.
- **Closing returned to the top.** Nothing stored the open follow-up in the URL, so refresh, Back and the Studio brief deep link (`/follow-ups?followup=<id>#...`) did not open the right person.
- **Errors lost typed input.** The message action redirected to `?notice=invalid` on any validation problem, closing the form and losing the draft.
- **Email-not-configured state was hidden.** The composer was always offered as working, even when the Desk could not queue email. A blocked queue attempt could look like a normal send.
- **Unavailable looked like empty.** When the load failed, the error notice sat above zero figures and "Nothing is due today" empty states, which looked like a calm list.
- **Recent contacts were cut at six with no way to see the rest**, and closed threads had no explanation that they never reopen.
- **Owner vs staff.** `getFollowupRepository()` already enforces owner-only in live mode and the database functions check `project_staff(true)`. All changes keep that boundary; `/follow-ups` remains owner-only and customer emails/notes never leave the owner page.

## 2. What changed and new ideas

- **Scannable cards.** Each card now shows:
  - the reason, timing and an explicit state tag (Due now, Due soon, Snoozed, Recently contacted, Closed);
  - the origin line ("From a finished project · Six-week check-in", "From a finished project · Review ask (eight weeks)", "From a new enquiry · Waiting for a reply", "Quote follow-up", "Brief follow-up", or "Added manually");
  - the customer name (link to the customer record), the detail, a "Named quote" chip when the nudge names a quote, and the plain-English why line;
  - a **Next step** box and an **Automatically** line that says what happens if nobody touches the entry (for example "Comes back to People waiting on you on 20 Dec." or "Stays closed. Automatic entries never duplicate or reopen.").
- **Review ask vs check-in is explicit.** A review ask is its own due group, its own origin label with "eight weeks (56 days)" wording and a note that it is separate from the six-week check-in.
- **Actions on the card.** Mark as contacted stays a one-click form. Write a message, Snooze, Close (confirmation) and Details open accessible native `<dialog>` modals; contacted rows offer Close thread and Details; closed rows are read-only with Details. Destructive Close is behind a confirmation.
- **Message composer modal.** Editable recipient, subject and suggested draft (from `followupDraft`), a required exact-message approval checkbox, and a clear rule line: the customer gets exactly what is approved and nothing sends directly. Validation errors return to the form and keep typed values (`useActionState`), and the message still queues only through `studio_queue_followup_message`. When email is not configured, the modal says so plainly, links to Integrations, keeps the draft readable/copyable, disables queueing, and the server action refuses with the same explanation. An explicit note covers people with no email on record. Preview mode explains that the demo store does not send real email.
- **Snooze modal.** Choose 7, 14 or 30 days; each choice shows the exact return date ("Back on 18 Dec", "Back on 25 Dec", "Back on 10 Jan") and states that automatic entries and closed threads stay as they are.
- **Close confirmation modal.** Explains that the thread moves to Closed threads, stays for records and never reopens automatically. Preview hides nothing about state; submission moves the card to the closed section.
- **Customer preview modal.** Shows why the person is here, where the entry came from, named quote, state, timing, due date, added date, last contacted / snoozed / closed dates, email, message state, next step, what happens automatically next, and links to the customer record, the source project or enquiry, and approved email templates. Action buttons switch to the composer, snooze or close dialog without losing the person.
- **URL state and return position.** `?followup=<id>&panel=preview|message|snooze|close` drives the open dialog. Opening from a card pushes a history entry; switching panels replaces it; Back closes the dialog; deep links from the Studio brief (`?followup=<id>#due|#upcoming|#contacted`) open the details dialog and refresh/back work. Closing returns to the same list position and focuses the trigger (or the card when the page was opened from a shared link). Closed threads open automatically when a close action lands on `#closed` or a closed person is deep-linked.
- **Clear states.** Distinct sections explain due now, recently contacted ("nothing else sends automatically"), snoozed, due soon and closed threads. Recently contacted has "Show all N contacted / Show fewer". An empty list shows one calm panel explaining what creates entries. An unavailable load shows an explicit unavailable panel with no misleading zero counts or empty states; figures render as `—` when data is missing.
- **No manual refresh.** Actions call `revalidatePath('/follow-ups')`, `/` (Today counts) and `/preview` in demo mode, then redirect to the destination section (`#contacted`, `#snoozed`, `#closed`) so moved cards are shown straight away.
- **No migration and no new dependencies.** Existing tables, RPCs and `followup-data`/`followup-sync`/`followup-plan` rules are unchanged. New pure helpers live in `web/lib/followups.ts`; existing exports and their behaviour are kept.

## 3. Files added or changed

- `web/lib/followups.ts` — added `followupStateOf`, `followupOrigin`, `followupQuoteLabel`, `followupNextStep`, `followupAutomaticNext`, `followupSnoozeReturn`, `followupRecordLink` and related types.
- `web/app/follow-ups/actions.ts` — `queueFollowupMessage` now returns validation/config errors with kept values (`useActionState` compatible), refuses queueing when email is not configured (live mode only), and all actions refresh `/follow-ups`, `/` and preview before redirecting to the right section.
- `web/app/follow-ups/page.tsx` — passes `emailReady` and `emailIssue` from `outboundProblem()`.
- `web/app/follow-ups/view.tsx` — now a client view with the reworked cards, section notes, show-all contact control, URL-driven dialogs (details, message composer, snooze, close confirmation), focus handling and honest empty/unavailable states.
- `web/app/follow-ups/followups.module.css` (new) — styles for the new card parts, dialogs and responsive layouts. No shared CSS was edited.
- `web/tests/followups.test.ts` — added tests for state mapping, origin labels (check-in vs review ask, quote vs brief, manual), quote chip parsing, next-step/automatic text for each state, snooze return dates and record links (6 new tests; 13 total in the file).
- `web/docs/area-reviews/08-follow-ups.md` — this note.

No changes to `web/app/preview/page.tsx`, `web/README.md`, `web/app/studio.css`, `web/app/business-loop.css`, `web/lib/followup-data.ts`, `web/lib/followup-plan.ts`, `web/lib/followup-sync.ts`, `web/tests/followup-sync.test.ts` or `web/tests/security.test.ts`. The Studio brief contracts (`isFollowupId`, `getFollowupRepository().queueMessage`, `Followup` type fields) are unchanged.

## 4. Verification

Run in `.worktrees/08-follow-ups/web`:

- `npm run typecheck` — pass (exit 0).
- `node --experimental-strip-types --test tests/followups.test.ts tests/followup-sync.test.ts` — 31 tests, 31 pass, 0 fail.
- `npm run build` — pass (exit 0); `/follow-ups` and `/preview` compiled as dynamic routes.
- Dev smoke check with `STUDIO_DEMO_ENABLED=true npx next dev -p 3408` (server stopped afterwards):
  - `GET /preview?view=follow-ups` → 200; cards include Next step, Automatically, origin labels, named quote chip and review figures.
  - `GET /preview?view=follow-ups&followup=60000000-0000-4000-8000-000000000002&panel=preview` → 200; preview dialog contains "Where this came from", "Six-week check-in", "Open the customer record", "Open the project" and "Approved email templates".
  - `GET /preview?view=follow-ups&followup=60000000-0000-4000-8000-000000000001&panel=message` → 200; composer contains the sample note, approval checkbox and queue button.
  - `GET /preview?view=follow-ups&followup=60000000-0000-4000-8000-000000000001&panel=snooze` → 200; radio choices show "Back on 18 Dec", "Back on 25 Dec" and "Back on 10 Jan".
- `git status` — only the intended files above; committed on `improvement/08-follow-ups`.

## 5. What could not be checked

- No live Supabase session or `.env.local` in the worktree, so live `/follow-ups` owner gating, the four server actions against the real RPCs, revalidation and the email-not-configured branch were verified by code, typecheck, unit tests and build only.
- No interactive browser click-through: dialog focus trap, Back/forward history behaviour, card focus restore, "Show all contacted" and responsive widths were checked by code and server-rendered HTML only (no screenshot tool in the worktree).
- The email worker send path was not exercised (unchanged).
- `tests/security.test.ts` was not run in the worktree; no RLS, RPC or migration changed.

## 6. Suggested `web/README.md` update

In **Customer follow-ups** (and **The business loop**), add:

> Each follow-up card says why the person is here, where an automatic entry came from (for example **From a finished project · Six-week check-in** or **From a finished project · Review ask (eight weeks)**), the named quote when one was sent, the one next step and what happens automatically next. **Write a message**, **Snooze** and **Close** open accessible dialogs driven by `?followup=<id>&panel=preview|message|snooze|close`, so refresh, Back and the Studio brief links reopen the same person and closing returns to the same place. The composer shows the editable recipient, subject and body with the exact-message approval checkbox and keeps typed input on errors. When email is not configured, it says so plainly and links to Integrations instead of pretending to queue; the card still allows **Mark as contacted**. Snooze choices show the exact return date. Reviewed statuses (due now, recently contacted, snoozed, due soon and closed) are separate sections, and an unavailable load is shown as unavailable rather than as an empty list. Deleting `/tmp/studio-demo-followups.json` still reseeds the sample list; no migration or environment change is needed for these screens.
