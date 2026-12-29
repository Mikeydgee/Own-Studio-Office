# Area review: Handoffs

Area: `/handoffs` and the task handoff panel on Today. Files: `web/app/handoffs/*`, `web/lib/handoffs.ts`, `web/tests/handoffs.test.ts`.
Branch: `improvement/04-handoffs`. No database migration was needed.

## Audit findings

- **Chains were hard to follow.** `/handoffs` grouped rows into `<details>` blocks with raw `Hop n · A → B` metadata, the full message, a JSON `<details>` wall and little summary. The chain header only showed the first subject and the last status, so the reader had to open each chain and read every hop to learn who holds the work now, whether it is queued, accepted or finished, or what it carries.
- **The routing rule was invisible.** "Through Michael" and "Direct exception" were not shown on hops; only an optional `Exception reason:` line appeared, and there was no check for a missing reason on a direct hop.
- **Next steps were missing.** Rows showed status labels but never said who must act next, what happens now, or when a chain is blocked because the receiving or source task was removed or is not available.
- **Owner-only finance chains looked like ordinary chains.** `sensitive` and Oscar hops were carried in the data but the page gave no owner-only label, no explanation that staff cannot see the chain, and no link to the owner finance area.
- **Shared data was a JSON wall.** Each hop printed pretty JSON inside `<details>` with no facts summary and no copy action.
- **The handoff form lost input and gave late errors.** `HandoffForm` used uncontrolled fields and native `required` only. A direct handoff with a short or missing exception reason failed on the server after a round trip, without inline character counts, no inline 8–400 character rule, no JSON validation preview, and no warning when the task already had an open outgoing handoff or the chain was at its eight-hop limit.
- **The task review panel was hard to scan.** It mainly contained the thread plus the form. It did not show a short chain status, the route, the next step, whether an outgoing handoff is blocked, or a link to the full chain in `/handoffs`. The form was hidden silently while a task was running and could be submitted again when an open handoff already existed, only to fail with a generic server error.
- **No hop-level details.** There was no card, modal or URL state to inspect one hop, its task previews, its shared data or its rule from the list without losing scroll position.
- **New handoffs did not refresh on `/handoffs`.** The page was dynamic, but there was no visibility/interval refresh control and no revalidation call from the send action.
- **Empty, unavailable and task-preview states were thin.** An unavailable load could look like an empty list. Deleting a receiving task left a "The receiving task was removed" note only inside each hop; it was not elevated to a blocked chain state. Missing source/receiving task previews had no distinct message.
- **No task previews.** Task ids were shown as bare links only, with no title, status, agent or review date even when the page could read the visible tasks under the same RLS.

## What changed and new ideas

- **Readable chain cards (`view.tsx`).** Each chain is now an article card with:
  - the route as named steps (`Pam → Michael → Meredith`), the chain status pill and an owner-only/finance badge when relevant;
  - a one-line summary: latest hop number, who sent it, when it started, who has it now (or finished by / blocked), and what it carries;
  - the one next step, and a blocked notice with the reason when the receiving task is removed or unavailable;
  - a primary task link for the state (receiving task in Today, or source task when the receiving task is gone), "View latest hop", expand/collapse hops and, for owners, an owner-finance link on finance chains.
- **Figure filters.** The summary figures are now buttons that filter chains (Messages/all, Open, Through Michael, Direct exceptions) with `aria-pressed`, a visible "X of Y chains" count at the correct scale and a clear-filter control. Unavailable figures stay as dashes and the filters are disabled.
- **Hop cards (`panel.tsx`).** Each hop shows `Hop n`, sender → recipient, status pill, Europe/London time, subject, a routing badge, owner-only badge when `sensitive`, a short "From … · with … now · Carries …" line, the direct exception reason when present, a blocked notice, the next step, the primary task link and a "View hop details" button.
- **Accessible hop dialog (`hop-dialog.tsx`).** Native `<dialog>` opened with `showModal()` for focus trapping, Escape to close, backdrop click to close and focus return to the trigger. It shows:
  - routing rule section: Through Michael / From Michael / Direct exception, the recorded reason (or a rule-broken warning if a direct hop has no reason), owner-only explanation for finance or owner-only chains;
  - next step section with holder, next step, blocked reason and hop position in the chain;
  - full message with preserved line breaks;
  - shared data facts grid, a "Full data (n fields)" disclosure with the raw JSON and a **Copy JSON** button with a polite live status (and a manual-copy fallback message when the clipboard is unavailable);
  - task preview cards for the source and receiving tasks (title, agent, status, review date when the visible task is in the map), with links to open each task in Today; distinct text for removed tasks, missing tasks and unavailable task previews;
  - one primary task link for the hop state plus secondary task link and Close.
- **URL state and list position (`view.tsx`).** Opening a hop pushes `?hop=<id>` via `window.history.pushState`; Back closes the dialog through a `popstate` listener; closing uses `replaceState` to remove `hop` without scrolling or navigating. `?hop=` and `?chain=` are read by the server page so refresh and sharing reopen the same hop/chain. Expanding chains is client state, so closing a dialog keeps the expanded chain and list position.
- **Parameters and task previews (`page.tsx`).** `/handoffs` reads validated `hop` and `chain` query params, loads visible `studio_tasks` rows for the handoff task ids under the existing RLS (title, status, agent, due date), separates a task query error from a missing task, adds `<RefreshWorkspace />` (60-second and on-visibility refresh) so new handoffs appear without a manual refresh, and passes `owner` for the owner-finance link.
- **Inline handoff form (`handoff-form.tsx`).**
  - All fields are controlled, so input stays in place after a server error.
  - The recipient route hint updates live: default route through Michael, from Michael, or direct exception.
  - The exception reason shows a live `n / 400` counter, inline rule state from `handoffReasonState` (missing, short, long, control characters, optional), `aria-invalid`, `aria-describedby` and a clear short message. This helper is tested to agree with `validateHandoff` for required and optional reasons.
  - Shared data is checked inline for valid JSON, object shape and the 10,000-byte app limit, with a "Carries: …" preview when valid.
  - The submit button is disabled while pending or while the reason/payload is invalid; server validation in `actions.ts` is unchanged as the final check.
- **Task panel (`panel.tsx`).** The panel now shows a short chain status line, route list, next step, owner-only/finance explanation (with owner finance link for owners), a link "Open this chain in Handoffs", the hop cards with details dialog, and a clear blocked state instead of the form when a task is running, already has an open outgoing handoff, is at the eight-hop chain limit, or is a finance task viewed by staff. It keeps the `<HandoffPanel task handoffs owner />` contract, so Today's `dashboard.tsx` needed no edit.
- **Server action (`actions.ts`).** Calls `revalidatePath('/handoffs')` and `revalidatePath('/')` before the existing redirect to `/?task=<newTaskId>&notice=handoff-sent#review`. All existing checks remain: membership/MFA, finance owner-only, payload parsing, `validateHandoff` and the `studio_send_handoff` RPC.
- **Pure helpers (`lib/handoffs.ts`).** Added `handoffRoute`, `handoffReasonState`, `handoffPayloadFacts`, `handoffCarries`, `handoffTaskLookup`, `handoffHopState`, `handoffChainState`, `handoffWhen`, `handoffTaskLinks`, `handoffPrimaryAction`, `handoffOutgoingState`, `handoffFilterMatches`. No existing helper signatures or validation rules changed.
- **New ideas shipped:** figure filters, chain-level next steps and blocked states, owner-only finance labels/links, task previews, copy-JSON, URL-driven hop dialog, automatic refresh on `/handoffs`, inline form guard for open outgoing handoffs and chain limits.

## Files added/changed

- `web/lib/handoffs.ts` — new pure route/state/payload/time/action helpers (existing code unchanged).
- `web/app/handoffs/page.tsx` — search params, task preview load, refresh control, owner flag.
- `web/app/handoffs/view.tsx` — client chain board, figure filters, expand/collapse, URL hop state, dialog host.
- `web/app/handoffs/panel.tsx` — client hop cards, panel status, form/blocked states, shared dialog (keeps `HandoffThread` and `HandoffPanel` exports and prop contract).
- `web/app/handoffs/hop-dialog.tsx` — new accessible hop details dialog with copy action and task previews.
- `web/app/handoffs/handoff-form.tsx` — controlled form with inline validation, reason counter, payload check and route hint.
- `web/app/handoffs/actions.ts` — path revalidation before redirect.
- `web/app/handoffs/handoffs.css` — new styles scoped to handoff classes (no shared CSS file edited).
- `web/tests/handoffs.test.ts` — 9 new tests (15 total) for route rules, reason validation agreement, payload facts, hop/chain state, blocked/removed tasks, outgoing blocks, London times, task links and filters.
- `web/docs/area-reviews/04-handoffs.md` — this note.

## Shared-file considerations

- No changes to `web/app/studio.css`, `web/app/business-loop.css`, `web/app/shell.tsx`, `web/app/layout.tsx`, `web/app/dashboard.tsx`, `web/app/preview/page.tsx`, `web/README.md`, `web/tests/security.test.ts` or any migration. `web/lib/studio.ts` was not changed.
- `HopDialog` imports `web/app/handoffs/handoffs.css`, so Today receives the new panel and dialog styles and `/handoffs` receives the board styles without touching shared CSS.
- `/preview` keeps compiling and its Today sample panel (`handoffs={[]}`) uses the new client panel without prop changes.

## Verification (run in `.worktrees/04-handoffs/web`)

- `npm run typecheck` — pass.
- `node --experimental-strip-types --test tests/handoffs.test.ts` — 15 tests, 15 pass, 0 fail.
- `npm run build` — pass (routes compiled, including `/handoffs` and `/preview`).
- Dev smoke check: `STUDIO_DEMO_ENABLED=true npm run dev -- -p 3123` and `GET /preview?task=sample-brief` returned HTTP 200 with no server errors; the task review rendered (the handoff panel itself is hidden on `/preview` because Today's `TaskReview` wraps `review-actions` in `!preview` — existing Today code, not edited here). Server was stopped afterwards.
- `git status` — only the intended files above; committed on `improvement/04-handoffs`.

## Could not check

- No live Supabase session in the worktree, so real `/handoffs` data, RLS filtering for staff vs owner, and a real handoff send/redirect were not exercised in a browser. The database rules and RPCs are unchanged and still covered by `tests/security.test.ts`.
- `tests/security.test.ts` was not run in this worktree (shared file; no migration or RPC change). The migrations test does not change.
- No interactive browser click-through of the dialog, clipboard copy or form on a live page (the worktree has no `.env.local` and `/handoffs` needs sign-in). The dialog and hop cards were verified by typecheck, build and unit tests for their data helpers only.
- Visual layout at narrow widths was checked by CSS review only.

## Suggested `web/README.md` updates (orchestrator applies)

In **Agent model and handoffs**, after the paragraph describing the Handoffs page, add:

> The Handoffs page shows each chain as a route card: the named steps, who holds the work now, the next step, a blocked state when the receiving task is gone, what the latest hop carries, and an owner-only badge for finance or owner-only chains. Each figure is a filter (Messages, Open, Through Michael, Direct exceptions). Opening a hop uses an accessible dialog driven by `?hop=<id>` so refresh, Back and sharing reopen the same hop without losing list position. The dialog shows the routing rule and recorded exception reason, the full message, shared data as short facts with the full JSON and a copy action one disclosure away, and previews of the linked tasks with links to Today. The page refreshes itself every 60 seconds and when the tab becomes visible.
>
> The handoff form on a task validates the exception reason inline (8 to 400 characters, with a counter) and the JSON data before sending, keeps input after a server error, and explains when sending is blocked: a running draft, an open outgoing handoff, the eight-hop chain limit, or finance work for staff. The task panel shows the chain status, route and next step, links to the full chain, and never offers sending while a hop is open. `20261213000000_agent_handoffs.sql` and no newer handoff migration are required for these screens; no environment variable changed.
