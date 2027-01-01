# Area review 12: Growth

Route: `/growth` (owner only), including `?view=content` and `?view=results` rollout views (unchanged), and the social studio at `/growth/social` (unchanged). Date: 30 December 2026.

## 1. Audit findings

- **Forms were buried in `<details>`; no URL state.** Add a lead, update a lead, add or update a campaign, add or update a social post, ask Thai Poe for a plan, save the monthly focus and mark an enquiry not a lead were all inline `<details>` panels. Nothing opened from a link, refresh or Back lost the open form, and saving lost the list position because redirects only returned to `#pipeline`, `#campaigns` or `#social-plan`.
- **Next steps and missing fields were quiet.** Lead cards showed only a date line; they did not say what to do next, did not flag leads with no next step, no next date, an overdue follow-up, a stale contact or a missing lesson on Won/Lost work, and did not link to the source enquiry. Campaign cards did not flag lead-less campaigns, campaigns past their end date or campaigns ending soon. Social posts had no next-step line.
- **Figures and attention were static.** The four figures were plain boxes with no counting rule or link. There was no single place to see overdue leads, leads with no next step, stale contacts, missing lessons or live campaigns without a linked lead.
- **Hidden/blocked states could look like an all-clear.** A failed opportunities, campaigns, social or review read showed one generic notice while still rendering zero figures, empty boards and calm empty states. Enquiry feed errors looked the same as "feed not connected", and a failed pipeline read was ignored when computing the watch list. Error notices used `role="status"`.
- **Tables broke on phones.** Campaign results and channels used the shared `.growth-table`; the global rule hides the third column under 680 px and the tables had no horizontal wrapper, so columns were unreachable on a narrow screen.
- **Weak cross-links.** Leads linked only to a customer record by contact name. There was no link to the source enquiry, campaign, Follow-ups or Today, and the "Slipping through" list had no rescue action on the page.
- **No automatic refresh and no cross-page revalidation.** Growth had no `RefreshWorkspace`, and actions did not revalidate `/brief` or `/` where owner briefing counts are read.
- **Stage moves and lessons cost extra steps.** Moving a lead needed the full edit form; marking a lead lost did not ask why; recording a lesson for won or lost work meant opening the full edit form. Campaign status changes also needed the full form.

## 2. What changed and new ideas

### Pure helpers (`web/lib/growth.ts`)

Existing helpers keep their behaviour and signatures. Added:

- **Due lines and flags:** `growthDueLabel` (no date, due today, overdue by N days, next date), `growthLeadFlags` (overdue, due today, no next step, no next date, stale contact, lesson missing, from an enquiry, campaign not found only when campaigns loaded) and `growthAttention` counts for overdue, due today, no next step, stale contacts, missing lessons (total, won and lost) and lead-less live campaigns plus campaigns ending soon.
- **One next step per record:** `growthLeadNextStep`, `campaignNextStep` and `socialPostNextStep` each return one short sentence and a tone.
- **Stage moves:** `growthStageMoves` returns the quick move(s) for a lead: New → Scoping, Scoping → Proposal sent, Proposal sent → Won, and Reopen for Won or Lost. Mark lost stays a separate confirmation that asks why.
- **Filters:** `growthLeadFilters` and `parseGrowthLeadFilter` (`all`, `due`, `overdue`, `no-next-step`, `stale`), `filterOpenOpportunities(rows, filter, today, channel)` for the board with an optional channel filter, and `campaignFlags` (not live yet, no leads linked yet, ends today/in N days, end date passed — mark done).
- **URL state:** `growthPanels`, `parseGrowthPanel`, and `growthHref` build `/growth` links from whitelisted state only (`notice`, `leads`, `channel`, `lead`, `campaign`, `post`, `enquiry`, `panel`).
- **Enquiry watch moved here** from the view (`enquiryWatch`, `EnquiryWatch`, `PipelineWatchRow`) so the page can call it while the view is a client component. Behaviour is unchanged: new enquiries unreplied for 2+ days, quotes unanswered for 7+ days, closed pipeline rows skipped.

### Page (`web/app/growth/page.tsx`)

- Accepts and validates `leads`, `channel`, `lead`, `campaign`, `post`, `panel` and `enquiry` alongside the existing rollout params. Lead, campaign, post and enquiry ids must be UUIDs; channel must be a known channel; panel and filter are parsed with the helpers above.
- Tracks failures per source (`opportunities`, `campaigns`, `social`, `review`, `pipeline`, `feed`) instead of one `unavailable` flag. The watch list is only computed when the enquiry feed and the pipeline read both succeed.

### View and dialogs (`web/app/growth/view.tsx`, `dialog-shell.tsx`, `growth.module.css`)

- The view is now a client component with URL-backed native `<dialog>` sheets (focus trap, Escape and backdrop close, scroll lock, focus restored on close) styled in `growth.module.css`. Shared `studio.css`, `business-loop.css` and `daybook/app.css` were not edited.
- **Figures** are clickable tiles with counting rules (open stage only, this month in London, ending in two weeks) and link to the pipeline, won month, campaigns or missed month. An **attention strip** links directly to filtered leads (overdue, due today, no next step, stale contact), won/lost leads with missing lessons and lead-less live campaigns. A calm all-clear line appears only when both lead and campaign loads succeeded and every count is zero.
- **Pipeline** has filter tabs with counts, a channel bar with "Show all channels", and cards that show channel, value, contact/customer link, the one next step, due line, last contact, next step text, source note, flags, source enquiry and campaign links, an **Open lead** dialog button and one quick stage-move button. **Follow up next** lists due leads that open the same dialog.
- **Lead dialog** (`?lead=<id>&panel=lead|edit-lead|lesson|lost|not-lead`) shows the next-step box with **Mark contacted today**, flags, full details, links to the customer, source enquiry, campaign, Follow-ups and a prefilled Today task, quick stage moves, **Mark lost…**, **Edit details**, **Record lesson / Edit lesson** and owner-only **This is not a lead**. Mark lost (`panel=lost`) requires the reason and saves the lesson and Lost stage in one step. The lesson panel works for won and lost leads.
- **Campaigns** show flags (not live yet, no leads linked yet, ends soon, end date passed), the one next step, result line, notes, **Open campaign** and one quick status button (Set live, Resume, Mark done when ended). The campaign dialog shows details, linked leads, quick status changes, **Edit status and notes** and **Ask Thai Poe for a plan** prefilled for that campaign.
- **Marketing results** no longer use the shared `.growth-table` responsive rule: the table is in a horizontal scroll wrapper with every column reachable, campaign names open the campaign dialog, lead-less rows are labelled and the counting rules are stated in plain words.
- **Social plan** cards show the one next step and open a dialog with quick **Mark posted** / **Mark skipped** buttons and the full status/result form. Add post is a dialog.
- **Channels** rows filter the pipeline by that channel and the table scrolls horizontally. **Keep in touch** names open the lead dialog and link to approved templates and Follow-ups.
- **Won recently** (`#won`, heading keeps `id="won-title"`) and **What we missed** (`#missed`) flag missing lessons and link to the lesson form; the monthly focus is saved from a dialog. `#pipeline`, `#campaigns`, `#social-plan`, `#missed`, `#won-title` and `#add-lead` anchors used elsewhere in the app still exist.
- **Enquiries to rescue** separates "feed not connected" from "could not be loaded", keeps "No enquiry has slipped this week" for a true loaded empty list, and adds a **Rescue enquiry** dialog with Open the enquiry, Create a task in Today (prefilled with the enquiry id and reference) and owner-only Mark as not a lead.
- Every source read failure shows an alert with a **Try again** button and hides the affected figures, tables and empty states. Error notices use `role="alert"`; success notices use `role="status"`.
- `RefreshWorkspace` refreshes the page every 60 seconds while visible, so figures, pipeline, channels, results and owner briefing counts update without a manual reload.

### Server actions (`web/app/growth/actions.ts`)

- Existing actions keep their validation and RPCs; redirects now return to the changed record anchor (`#lead-<id>`, `#campaign-<id>`, `#post-<id>`) with the selected lead filter kept, and call `revalidatePath('/growth')`, `/brief` and `/`.
- New actions: `moveLeadStage` (one-click advance or reopen, re-reading the row so other fields stay intact; a lost stage is refused because marking lost must record a reason), `markLeadContacted` (sets last contact to today in London), `saveLeadLesson` (lesson on a won or lost lead) and `markLeadLost` (Lost stage plus required reason in one call). `setCampaignStatus` changes status while keeping the saved notes.
- New notices: `lead-moved`, `lead-contacted`. Validation failures still show clear error notices.

### Database

No migration was needed: every change uses the existing `studio_create_opportunity`, `studio_update_opportunity`, `studio_set_lead_campaign`, `studio_create_campaign`, `studio_update_campaign`, `studio_create_social_post`, `studio_update_social_post`, `studio_save_growth_review` and `studio_skip_enquiry_lead` functions with their existing owner checks. `npm run db:check` was not required for this change.

## 3. Shared-file edits

None. `web/app/growth/*`, `web/lib/growth.ts`, `web/tests/growth.test.ts` and the new area note only. No shared CSS, shell, navigation or README edits.

## 4. New tests (`web/tests/growth.test.ts`)

Added 12 tests (25 total in the file, all pass): due line, lead flags, one next step, stage moves, pipeline filters (including channel), attention counts, campaign flags and next steps, social post next steps, URL whitelist/parsing, moved `enquiryWatch`, and source checks for URL state, dialog accessibility, error roles and action exports/revalidation.

## 5. Checks run

- `npm run typecheck` — pass.
- `node --experimental-strip-types --test tests/growth.test.ts` — 25 tests, 25 pass, 0 fail.
- Dev smoke in the worktree with `STUDIO_DEMO_ENABLED=true npx next dev -p 3123`: `/preview?view=growth` returned 200 (32,122 bytes); `/growth`, `/growth?panel=add-lead` and `/growth?panel=lead&lead=bad` compiled and returned 307 to sign-in as expected without a session; the dev log showed no errors. Server stopped and `.next` removed afterwards.
- `npm run build` was not run in this worktree (lead runs the combined build after merging to avoid six parallel builds on four cores).

## 6. What could not be checked

- No authenticated live round trip: opening dialogs from URLs, saving each form, quick stage moves, quick campaign status, lesson/lost flows, social post buttons, watch rescue, anchor scroll and refresh after save were not exercised against Supabase.
- No browser or visual pass: keyboard focus order, Escape/backdrop close, focus restore, 320/390/1440 px layout and dialog scrolling were checked by code review, typecheck, unit tests and the dev compile only. The lead and reviewers should look at `/growth` on a phone width and with a screen reader.
- The `/growth?view=content` and `/growth?view=results` rollout views and `/growth/social` were left unchanged and were not re-tested here.
- Existing shared tests (`web/tests/security.test.ts`, brief and customer tests) were not run in this worktree; no database function, RLS policy or schema changed.

## 7. Suggested `web/README.md` update

In **Growth, marketing and missed opportunities**, after the existing paragraphs, add:

> `/growth` opens with clickable figures and an attention strip for overdue leads, leads due today, leads with no next step, stale contacts, missing lessons and live campaigns with no linked lead. Leads are grouped by stage with filter tabs (`?leads=due|overdue|no-next-step|stale`), a channel filter (`?channel=`) and cards that show the one next step, due line and flags. Lead, campaign, social post, monthly focus, ask-Thai-Poe and enquiry-rescue forms open in accessible, URL-backed dialogs (`?lead=<id>&panel=lead|edit-lead|lesson|lost|not-lead`, `?campaign=<id>&panel=campaign|edit-campaign`, `?post=<id>&panel=post`, `?panel=add-lead|add-campaign|add-post|ask|review|rescue`) so Back, refresh and sharing work and closing returns to the same place. Lead cards and dialogs offer one-click stage moves, Mark contacted today, Mark lost with a required lesson, and links to the customer, source enquiry, campaign, Follow-ups and a prefilled Today task. Campaigns, results, channels and social posts carry one plain next step; result tables scroll on phones; failed reads show an alert with Try again instead of an empty or all-clear state. The page refreshes every 60 seconds while visible and every change revalidates Growth, the weekly brief and Today. No new migration is needed.
