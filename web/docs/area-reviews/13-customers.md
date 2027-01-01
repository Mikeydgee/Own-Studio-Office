# Area review 13: Customers

Route: `/customers` (owner only). Date: 30 December 2026. Branch: `improvement/13-customers` (worktree, base `d929dc8d`).

## 1. Audit findings

- **The next action did not say why it was first.** The card named one action, but not what was waiting, for how long, or who held it. A reply to a waiting enquiry always sent the owner away from the customer even when the conversation was on the same page.
- **The reply was an inline wall with no exact preview.** The email thread used collapsed `<details>` rows and an inline form. There was no separate preview of the exact recipient, subject and body before approval, a validation error redirected and lost the typed message, and there was no link to the review task in Today for an outbound message. The thread also kept the oldest 100 messages when more existed, instead of the newest 100.
- **Search was hidden and could merge two people.** Exact lookup sat inside a collapsed disclosure, free-text directory search used POST only, and there was no URL-backed search across customers. A name shared by two people with different emails matched records for both and merged them into one profile. There was no clear "several people match" or "no match" state with the query kept in the URL.
- **No URL state or dialogs.** Reading a full message, writing a reply and adding anything for the customer had no dialog or URL state, so refresh, Back and sharing could not reopen them and closing could not return focus or position.
- **Quick actions were missing.** The page could not add a follow-up, task, note or question for the customer without leaving, and studio notes (`studio_notes`) never appeared on the timeline even though quick add creates them.
- **Timeline links were coarse.** Questions linked to the generic waiting or answered list, follow-ups linked to a bucket instead of the record, and email items had no route to the Today review task.
- **Errors could look like a clear all-clear.** All failed reads were merged into one notice. A failed questions, follow-ups or leads read still showed zero counts and "Nothing is waiting. Good work." The timeline and thread showed empty states when their reads failed.
- **Missing contact detail was a dead end.** The header said to add an email later, with no way to do it from the page.
- **Preview parity gap (shared).** `/preview?view=customer` existed in the earlier preview page, but the current Daybook prototype has no `customer` view. `customerHref(..., preview)` still points at `/preview?view=customer`, which the prototype renders as Today. This is a shared preview-page gap and was not changed here.

## 2. What changed and new ideas

### Pure helpers (`web/lib/customer.ts`)

Existing exports keep their behaviour. Added:

- **Waiting context:** `customerLondonDay`, `daysWaiting`, `waitingText` use Europe/London calendar days, including BST boundaries. `CustomerNextStep` now carries `why`, `waitingOn`, `waitingDays`, `since` and `quick`. Every next action says why it is first, who it waits on and how long it has waited. The enquiry next action becomes **Write a reply** with a `quick: 'reply'` action when a client email is on record.
- **Search and identity:** `customerRoster` groups people by email, then name, and attaches name-only project and lead records to matching email groups. `customerCandidates` returns everyone matching a name or exact email; `customerIsAmbiguous` is true when a name matches several emails and no email was chosen. `searchCustomers` ranks exact matches first, then prefix and substring matches. An unknown email still falls back to the name search.
- **Exact reply rules:** `customerReplyParent` and `customerReplySubject` pick the newest client message for threading and never stack `Re:` prefixes. `customerReplyProblem` validates recipient, subject, body and confirmation for both the composer and the server action.
- **Timeline fixes:** question items now open `/questions?question=<id>#waiting|#answered`, follow-up items open `/follow-ups?followup=<id>#<anchor>`, outbound email items carry `taskHref` to `/?task=<id>#review`, studio notes from `studio_notes` appear on the timeline and link to their project when known, and the email thread keeps the newest 100 messages in time order instead of the oldest 100.
- **No database change.** No migration was added. The existing owner-only `studio_queue_customer_reply`, `studio_create_question`, `studio_create_followup` and `studio_add_note` functions are unchanged.

### Server actions (`web/app/customers/actions.ts`)

- **`replyToCustomer`** now uses form state. It checks the owner boundary, validates the exact message on the server with `customerReplyProblem`, returns field errors with the typed values kept instead of redirecting and losing them, calls `studio_queue_customer_reply` once, looks up the review task for the new outbox row, revalidates and redirects to the same customer with `notice=reply-queued&task=<reviewTaskId>#email-thread`. Nothing sends directly.
- **`addCustomerQuestion`** (new) lets the owner add a question for this customer from the customer record. It validates length, email and source, calls `studio_create_question`, revalidates Questions, Answers, the public brief page, Customers and Today, and returns state without leaving the page.
- **`browseClients`** is unchanged (POST keeps directory terms out of URLs).

### Page and view (`web/app/customers/page.tsx`, `view.tsx`, `customers.module.css`, `directory.tsx`)

- **URL-backed search:** the no-selection page now leads with a GET search form (`?q=`). Results show each person's name, email, record counts and last record date, with a clear "several people match" note and a no-match state that keeps the query and offers Clear search and Add client. Search by exact name or email stays available in a disclosure. Directory entries also link to the customer record.
- **Several people, same name:** the page never merges them. When a name without an email matches several emails, a chooser lists each person with their email and record counts and links to `/customers?name=…&email=…` for the right one.
- **Header and next action:** the header carries **Reply to client**, **Quick actions**, **Search the Desk** and a disabled reply button with a plain reason when no email is on record. The next action card shows the waiting label, waiting time chip, since date, a plain "Why first" line, the on-page **Write the reply** button where a reply can be taken here, and the link to the source record. When critical reads fail it says records could not be loaded instead of showing a false all-clear.
- **Email thread:** each message shows a short preview, delivery state, **Read full message** and, for outbound mail, **Review task in Today**. The inline form is replaced by a URL-backed reply dialog (`?panel=reply`, with an optional `&message=<inboundId>` for replying to a specific client message). It shows the exact To, Subject and Message in a preview box that updates as you type, the approval checkbox, a plain warning when email sending is not configured (queueing still works), and server field errors. The queued notice includes a direct link to the review task in Today.
- **Accessible dialogs:** reply, read message and quick actions use native `<dialog>` modals opened from URL state (`?panel=reply|message|quick`, `&message=<id>`, `&action=followup|task|note|question`). They support Escape, backdrop click, focus return to the trigger and browser Back/Forward; closing keeps the customer and position.
- **Quick actions without leaving:** a tabbed dialog adds a **Follow-up** (reason, detail, due date, optional email when missing), **Task**, private **Note** or **Question** for this person. Each uses the existing quick-add action or the new question action, keeps typed input on error, refreshes the record on success and links to the new list (Follow-ups, Today or Questions). The Contact panel also has Add follow-up, Add task, Add note and Add question buttons.
- **Timeline and waiting lists:** timeline items deep-link to the exact record and show the Today review link. Waiting questions and due follow-ups in the aside deep-link to their own records and show waiting time. Studio notes appear on the timeline.
- **Honest unavailable states:** each source (enquiries, projects, questions, follow-ups, leads, emails, notes) keeps its own error flag. Failed sources show which reads failed, a Refresh button, "Unavailable" or "Incomplete" counts instead of zero, and an unavailable card instead of "Nothing is waiting" when critical reads fail. The thread, timeline and aside panels no longer show empty or "Good work" states when their reads failed.
- **Styles:** new `web/app/customers/customers.module.css` only. No shared stylesheet changed.

### Tests (`web/tests/customer.test.ts`)

Added tests for London waiting days across BST, the why/who/how-long next action (including Write a reply and the clear state), exact timeline deep links and Today review links, studio notes on the timeline, newest-100 email ordering, roster grouping and free-text search, same-name ambiguity and email disambiguation, and reply threading/subject/validation helpers. Existing tests still pass unchanged.

## 3. Shared-file edits

None. `web/app/shell.tsx`, `web/app/daybook/app-nav.ts`, shared stylesheets, `web/README.md` and `web/tests/security.test.ts` were not edited. `directory.tsx` and `view.tsx` are within the Customers area.

## 4. Checks run

Run from `.worktrees/13-customers/web`:

- `npm run typecheck` — pass.
- `node --experimental-strip-types --test tests/customer.test.ts tests/search.test.ts tests/robin-saved-clients.test.ts` — 24 tests, 24 pass, 0 fail.
- No migration was added, so `npm run db:check` was not needed.
- `npm run build` was left to the lead's combined build across all merged branches (six agents share 4 cores and 7 GB RAM).

## 5. What could not be checked

- No browser or visual pass: `/customers` is owner-only and needs a configured Supabase session; the worktree has no `.env.local`. Dialog focus order/return, Escape and backdrop close, responsive layout at 390/768/1440, and the exact-preview box were checked by code review, typecheck and tests only.
- No live Supabase round trip for queueing a reply, linking the review task, adding a question, follow-up, task or note, or refreshing the record after quick actions. The existing RPCs and owner-only rules are unchanged and remain covered by `web/tests/security.test.ts`; the new action paths are typechecked only.
- No live `/preview?view=customer` check because the current Daybook prototype has no customer sample view (see finding above).
- The full test suite was not run in this worktree (shared files); the lead runs it on the merged branch.

## 6. Suggested `web/README.md` updates

In **Client conversations**, after the existing paragraph, add:

> `/customers` leads with a name or email search kept in the URL (`?q=`), with exact name/email lookup, saved clients and a project-client directory below it. A selected customer stays at `/customers?name=…&email=…`; when one name belongs to several emails, the page asks which person to open instead of merging their records. The record header and next-best-action card say why that action is first, who it waits on and how long it has waited. Each action opens an accessible URL-backed dialog: writing a reply (`?panel=reply`) shows the exact recipient, subject and message before approval and threads to the client's last message; reading a full message (`?panel=message&message=<id>`) and quick actions for a follow-up, task, note or question (`?panel=quick&action=…`) close back to the same record. The email thread shows short previews with delivery state and links outbound mail to its review task in Today. Timeline items deep-link to their own enquiry, question, follow-up, project, lead or Today task, and studio notes appear on the timeline. Failed reads stay separate: counts show Unavailable or Incomplete, never a false all-clear. No new migration is needed beyond `20261212220000_customer_reply.sql`.
