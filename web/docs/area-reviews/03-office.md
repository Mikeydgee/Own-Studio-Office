# 03 · Office area review

Route: `/office` (live) and `/preview?view=office` (sample). Staff and owner; the Finance desk (Oscar) is owner only.

## 1. Audit findings

- **Hard to read:** each desk showed only one priority task and a count of "other" open tasks. Nothing showed what the other tasks were, so staff had to leave Office for Today to see a role's queue.
- **Hidden reasons:** states were labels alone. "Draft delayed" did not say whether the worker had not claimed the draft or whether it had passed the 4-minute claim window. "ETA pending" did not say that a role needs at least three completed drafts in the last 30 days before an estimate may show. A review date sitting on a queued task could read "Review overdue" without saying what was overdue.
- **No next step:** a desk showed a state but not who or what it waited on, or the one thing to do next. Idle desks did not suggest adding work.
- **Owner vs staff:** the owner-only rule for Oscar was enforced in RLS and the RPC, but the UI only hid the desk. Nothing marked finance work as owner-only or explained staff visibility.
- **Overload and owner attention:** workload was a bare count with no overload signal, and nothing told the owner which desk needed them now, which reviews were overdue or which drafts were delayed.
- **Extra clicks:** opening a task in Today was one click, but adding a task for a specific role meant leaving Office, using Quick add or Today, and choosing the role by hand. There was no navigation to Today, Projects or Handoffs from Office.
- **Unavailable and empty states:** when the RPC failed, all desks said "Unavailable" and the page alert appeared, but there was no distinction between a broken read and a quiet desk; there was no partial-failure state. The preview sample had no way to show a desk's work list.
- **Shared component risk:** `web/app/office/view.tsx` is imported by `web/app/preview/page.tsx`. Keeping the existing props (`work`, `owner`, `now`, `preview`) compatible avoids editing the shared preview page.

## 2. What changed and new ideas

- **Desk cards are now actionable:** each desk shows its current task, plain state label, one short status line, one next step, review deadline, workload, and badges for overload, overdue review and owner-only finance work. The task title still opens the same task in Today (`/?task=<id>#review`), and a new **Open desk** button opens an accessible dialog.
- **Desk dialog with URL state:** `?desk=<agent>` opens the role's dialog; `?desk=<agent>&new=1` opens the new-task form; closing removes the parameters. Refresh, browser Back and sharing keep the same desk open, and closing returns focus to the desk button. The dialog uses `role="dialog"`, `aria-modal`, a focus trap, Escape to close, and a backdrop click to close.
- **Per-role work list:** the dialog lists every visible open task for that role in the same priority order as the RPC (fresh drafting, stale drafting, review, failed, queued, then due date, creation time and id). Each item shows its state, lane, review date or overdue review date, timing, **Waits on** and **Next step**, an expandable brief preview (when the brief row is loaded), and **Open in Today**.
- **New task for this role:** a server action (`web/app/office/actions.ts`) adds a task with the desk's role preselected. It validates title (1–160), brief (1–8,000), lane and optional UK review date in `validateOfficeTask`, checks membership with `requireMember`, returns validation and database errors inline while keeping the typed values, and blocks staff from adding finance work for Oscar. RLS repeats that owner rule. On success it revalidates the layout and redirects to `/office?desk=<agent>&notice=created#office-floor`, so the task appears on the desk and on Today without a manual refresh.
- **Studio at a glance:** five tiles above the floor show **Needs the owner now**, **Overdue reviews**, **Delayed drafts**, **Overloaded** (four or more open tasks) and **Idle** roles. Each name is a button that opens that desk. Staff never see Oscar or finance work in any tile.
- **Plain words:** queued, drafting, ready for review, needs attention, delayed, idle and unavailable each have one plain label, a contextual status line and a next step. Estimates say in plain words that they come from the role's recent drafts in the last 30 days; when there is not enough history the desk says an estimate is not ready instead of guessing. Delayed drafts say why (not claimed yet, or past the 4-minute claim window).
- **Partial and unavailable reads:** the page reads the RPC (current task and estimate) and the visible open task list separately. If both fail, every desk says unavailable with a refresh step. If only one fails, the other is still shown with a softer notice, and a list fallback merges the RPC top task so nothing disappears.
- **One-click navigation:** Today, Projects and Handoffs shortcuts sit in the Office header (Handoffs is hidden in preview). Preview links point to `/preview` and `/preview?view=projects`, and the add-task form is turned off with a clear note in preview.
- **No new dependencies and no data change:** all new styles live in `web/app/office/office.css`. No migration was needed because the list reads `studio_tasks` with the existing session client and RLS. The existing `studio_office_work()` RPC is unchanged.

## 3. Files added or changed

- `web/lib/office.ts`: added task/desk view types, `draftDelayReason`, `officeItemView`, `buildOfficeDesks`, `officeOverview`, `validateOfficeTask`; kept `draftTiming` and `reviewOverdue` unchanged.
- `web/app/office/page.tsx`: loads the RPC and the visible open-task list, builds desk views for the refresh interval.
- `web/app/office/view.tsx`: now a client component with desk cards, overview tiles, accessible URL-driven dialog, focus handling, legend and shortcuts.
- `web/app/office/new-task-form.tsx`: new client form with pending state and inline errors.
- `web/app/office/actions.ts`: new `createOfficeTask` server action.
- `web/app/office/office.css`: extended desk styles, overview tiles, dialog, work list and form.
- `web/tests/office.test.ts`: kept both existing tests and added four tests covering guidance text and estimates, priority order and staff hiding, fallback/idle/overload/unavailable states, overview aggregation, and new-task validation.
- `web/docs/area-reviews/03-office.md`: this review.

## 4. Shared-file edits

- None to other areas. `web/app/preview/page.tsx` was not edited: `OfficeView` keeps its existing `work`, `owner`, `now`, `preview` props and falls back to the RPC's current task per desk when no open-task list is passed. `web/lib/studio.ts`, `web/tests/security.test.ts`, `web/app/studio.css`, `web/app/business-loop.css`, `web/app/shell.tsx` and `web/README.md` were not edited. No migration was added.

## 5. Verification

Run in `.worktrees/03-office/web`:

- `npm run typecheck` — passed (exit 0).
- `node --experimental-strip-types --test tests/office.test.ts` — passed, 6 tests, 0 failures.
- `node --experimental-strip-types --test --test-name-pattern="office shows the highest-priority visible work" tests/security.test.ts` — passed (1 test) confirming the unchanged RPC and its RLS behaviour.
- `npm run build` — passed (exit 0; `/office` and `/preview` built as dynamic routes).

## 6. What could not be checked

- No visual browser pass: the worktree has no `.env.local` and I did not copy secrets, so `STUDIO_DEMO_ENABLED=true npm run dev` was not run. The `/preview?view=office` rendering, dialog animation/focus behaviour in a real browser, and the live Supabase round trip for creating a task (RLS insert, redirect and refresh) should be checked on the merged branch with real or demo credentials.
- Staff and owner views were verified through pure helper tests and review of the RLS policies, not against a live Supabase project.

## 7. Suggested `web/README.md` update

Replace the Office paragraph in **Run locally** (line 17) with:

> The Office tab shows each role's desk with its current task, plain state, workload and review deadline. Open a desk to see all of that role's open work, what each item waits on, its next step and an expandable brief preview. From there you can open a task in Today or add a task for that role without leaving Office. Desks flag roles that are overloaded (four or more open tasks), reviews that are overdue, and delayed drafts with the reason. Finance stays visible only to owners; staff do not see Oscar's desk, finance work or the finance form. A running draft gets a remaining-time estimate only once its role has at least three usable completed drafts from the past 30 days; otherwise the desk says an estimate is not ready instead of guessing. New tasks appear on Today and on the right desk straight away. Adding tasks is turned off in the `/preview?view=office` sample.
