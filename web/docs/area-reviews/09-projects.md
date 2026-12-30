# Area review 09: Projects

Routes: `/projects`, `/projects/new`, `/projects/[id]`, `/projects/decisions`, and the public client link `/client/[token]`. Staff and owner. Prompt 9 of the Own. Studio Desk area improvements (29 December 2026).

## 1. Audit findings

- **The project page did not lead with what needs attention.** The overview opened with the description and key facts. Blocking decisions, overdue decisions, missing brief facts, stale reviews, missing drawing revisions, snags and pending sign-off were spread across separate panels far below or on other pages. Nothing listed them together or named who must act next.
- **Decisions could not show their state at a glance.** Each entry showed the status pill and impact facts, but no plain next step, no named waiter, no warning for an overdue blocker, and no note that a blank impact means unconfirmed while zero means no extra cost or time. The impact wording "To confirm" and "£0.00" were easy to misread.
- **Forms were buried in `<details>` blocks and lost input on errors.** Add/edit decision, record outcome, record drawing issue, answer a Project Supervisor question, apply reviewed details, add a portal update, set the payment status and edit project details were inline disclosures. Most server actions redirected with a generic `?notice=invalid` on a validation error, clearing everything typed. There were no URL-addressed modals, so refresh, Back and sharing did not reopen a form.
- **The project status text was long.** Seven stages sat as one horizontal row with a stage description only in a `title` attribute; progress and stage were not summarised in words.
- **Owner-only steps were not clearly separate.** Staff could see the decision form fields but not which action needed the owner (recording an outcome, recording sign-off evidence, setting client payment) and the sign-off panel gave no step-by-step checklist with waiter and evidence.
- **Client link management had no preview and a weak revoke flow.** The owner could create or revoke a link and copy it once, but could not see what the client would see before sharing, and the revoke button submitted straight away. The capability URL warning was light.
- **Client-visible decisions did not show their wording.** The Project portal panel listed only the title and deadline for open decisions. Staff could make a decision visible to the client without seeing the exact detail the client would read.
- **Integration panels were empty placeholders.** The Procurement and Finance panels on `/projects/[id]` only linked away. They did not show counts, committed value, cost totals or warnings, and there was no list of the project’s open tasks on Today or prefilled Today task link.
- **Open decisions across projects lacked details.** `/projects/decisions` showed title, project and deadline, but not impact, who records the outcome, the evidence required, a next step, or filters for blockers and overdue items.
- **The new project form was bare.** Starting from an enquiry carried the brief, client and company, and a hidden enquiry id, but the title was empty, the enquiry details for review were not shown, and the saved project did not attempt to link the source enquiry id.
- **Empty, unavailable and stale states.** The project page treated a failed query as a whole-page error, but partial failures (decisions, drawing log, tasks, procurement, finance) were not distinguished from empty data. A failed decisions query could have left the summary looking clear.

## 2. What changed and new ideas

### Shared logic (`web/lib/project.ts`, `project-decisions.ts`, `client-portal.ts`)
- **Decision guidance:** `decisionImpact` turns blank impacts into "Cost impact to confirm"/"Programme impact to confirm" and a recorded zero into "No extra cost"/"No extra time". `decisionGuidance` gives each decision a plain status label (Overdue blocker, Blocking work, Overdue, Open, Approved, Declined, Withdrawn), tone, waiter, owner-only flag, next step, action label and the evidence needed to close. `decisionSummary` counts open, blocking and overdue rows.
- **Project attention list:** `projectAttention` builds one ordered list (urgent, attention, info) from real data: blocking or overdue decisions (up to three) plus a summary of remaining open decisions; brief facts found by Meredith waiting for confirmation; missing project facts (with the first question prefilled); drawing register gaps; snag count and sign-off readiness; paused projects. Each item names who must act, whether it is owner only, any due date, why it matters, the one next step, and a link to the exact dialog or section. Preview mode uses hash links only. A failed source produces a "may be incomplete" state instead of "nothing is blocked".
- **Compact project summary:** `stageOverview`, `projectProgressText`, `signoffSteps` (snags cleared, Client Approval point reached, sign-off requested, client approval evidence recorded — each with state, waiter and detail), `projectLane`, `projectEnquiryHref` (linked enquiry or reference search fallback) and `projectNewTaskHref` (prefilled Today new-task URL).
- **URL contract:** `projectPanels`, `parseProjectPanel` and `projectPanelHref` define the dialog state for `?panel=…` plus optional `decision`, `issue` and `field` params, with validation.
- **Client link preview:** `clientLinkPreview` builds exactly what the client link shows using only client-designated fields: title, stage, progress, next step, payment label, sign-off state, visible updates only and client-visible open decisions with a detail. Hidden updates and decisions, internal notes, costs, supplier data, closed decisions and non-HTTPS image links are dropped.

### Project page (`web/app/projects/views.tsx`, `[id]/page.tsx` and new client components)
- **Status header first:** `/projects/[id]` now opens with a **Needs attention** panel: current status (Active, Paused, Completed, Sign-off pending, Ready to sign), stage and progress in words, the attention list with waiter tags, owner-only tags, due dates, next step and one action per item, or a calm "Nothing is blocked right now" state. A partial-failure alert stops the page claiming clear when a signal failed.
- **Readable stages:** the seven design stages are a compact numbered rail (done tick, current highlighted, future muted) with the current stage's description in text and the progress bar. The project list at `/projects` now shows stage, progress, blocking and overdue decision counts.
- **Attention links open the exact form:** `?panel=decision-new`, `decision-edit`, `decision-outcome`, `drawing-new`, `drawing-void`, `supervisor-answer`, `supervisor-apply`, `supervisor-dismiss`, `portal-update`, `portal-payment`, `portal-enquiry`, `client-link`, `client-preview`, `project-edit`, `signoff-request` and `signoff-record` are accessible native `<dialog>` modals built with one shared `ProjectDialog` (focus trap, Escape, backdrop click, focus return, body scroll lock). `useProjectPanel` keeps the open dialog in the URL: opening pushes history, closing replaces it without scrolling, Back and forward work, and refresh or a shared link reopens the same dialog.
- **Structured forms keep input:** save decision, record outcome, record drawing issue, answer question, apply/dismiss review, add portal update, set payment, save project details and create project now use `useActionState`. Validation and save errors stay in the dialog with every typed value; success redirects to the updated record with the existing notice/hash flow.
- **Owner and staff separation:** owner-only controls are labelled and only shown where allowed — record outcome, record sign-off evidence and completion, set client payment status, manage/revoke/preview the client link. Staff still add and edit open decisions, record drawing issues, answer nothing (Supervisor questions are owner only), add portal updates, toggle visibility and edit project details as before. Server actions keep every server-side check and RLS rule.
- **Sign-off checklist:** the sign-off card lists each step, its state, who acts and what evidence is needed; forms for requesting and recording sign-off are dialogs. Completing a project still runs through `studio_project_signoff`, which sets 100%/Handover and keeps the existing six-week follow-up path.
- **Drawing issues:** cards with current/voided state, anchor ids for deep links, "Add decision for this revision", and an owner-only confirmation dialog before marking an entry recorded in error. The register never appears on the public link.
- **Project Supervisor:** a dedicated client panel shows reviewed facts with evidence passages, "Review and apply facts" and "Close draft" confirmation dialogs, queue-review form, and per-question **Answer** dialogs for the owner (with the field's input type and validation). Missing facts show which questions are waiting.
- **Project portal:** summary tiles (visible updates, decisions shown, payment), update cards with visible/hidden pill, photo link, show/hide action; client-visible decision cards with detail, deadline and toggle; dialogs for adding an update, linking the quote enquiry and (owner) setting payment status.
- **Client link manager (owner only):** status (active/expired/none, expiry date), current next step, Manage dialog (create/replace, copy + open the one-time link, revoke behind a confirmation warning), and a Preview dialog rendering the exact client view from `clientLinkPreview`.
- **Linked work:** the overview lists the project's open tasks from Today (title links to `/?task=<id>#review`, status, agent, review date), with a prefilled "Start a task on Today" link. The header quick links go to the linked enquiry (or reference search), tasks, procurement, finance/expenses, client portal and the studio calendar.
- **Procurement panel:** live summary of open items, late items, delivery not confirmed, committed value and the top flagged items with the reason, using existing `web/lib/sourcing.ts` helpers and a link to `/sourcing?project=<id>`.
- **Finance panel (owner):** live project cost tiles for open commitments, invoices to pay and paid, each naming the row count it includes, plus record count and rows without a receipt link; links to `/finance?project=<id>`. Staff see an owner-only explanation and a "Submit an expense" link to `/finance?project=<id>&add=1`; staff queries never load the project ledger.
- **Auto-refresh:** the project page includes `RefreshWorkspace` so panels refresh every 60 seconds and when the tab becomes visible; every save/redirect also revalidates `/projects`, `/projects/[id]` and `/projects/decisions`.
- **Project list and new project form:** `/projects` shows blocking/overdue counts. `/projects/new?enquiry=<id>` shows the source enquiry card (reference, contact, email, phone, company, received date, brief) and prefills the title, type, client, company and brief. Creating from an enquiry saves the reference and makes a best-effort `studio_set_project_enquiry` call (linking by id works when the enquiry already has a pipeline row; Enquiries' reference fallback covers the rest). Errors keep input.
- **Open decisions (`/projects/decisions`):** summary counts (open, blocking, overdue), filter chips for All open / Blocking work / Overdue, cards with impact wording, evidence needed, who acts, next step, and a primary link that opens the exact outcome or edit dialog on the project page (deep links work even when the decision is outside the first register page).

### New ideas shipped
- Status-first project overview with one ordered attention list and per-item primary action.
- Cross-project decision filters with counts and deep links straight into the edit/outcome dialog.
- Client link preview built from the same client-safe projection, shown before sharing.
- A visible sign-off checklist with evidence wording instead of one status label.
- Per-item impact wording that separates "unconfirmed" from a recorded zero.
- Partial-failure honesty across overview, register, drawings, portal, procurement and finance panels.

## 3. Files added and changed

- `web/lib/project.ts` — panel URL helpers, attention list, stage overview, sign-off steps, project links. `Project` gains optional `source_enquiry_id`.
- `web/lib/project-decisions.ts` — `formatProjectPounds`, `decisionImpact`, `decisionGuidance`, `decisionSummary`.
- `web/lib/client-portal.ts` — `ClientLinkPreview`, `clientLinkPreview`.
- `web/app/projects/views.tsx` — `ProjectIndex` stage/signal display, rewritten `ProjectOverview` with status panel, stage rail, attention cards, quick links and linked work.
- `web/app/projects/[id]/page.tsx` — extra queries (open decisions for attention, active drawings, open tasks, procurement items, owner-only project expenses, focus decision, portal decision detail, link expiry), dialog URL parsing, loading/refresh, procurement and finance panels, preview data.
- `web/app/projects/actions.ts` — state-returning server actions with validation that keeps input, revalidation, best-effort enquiry link on create; owner/staff checks unchanged.
- `web/app/projects/portal-actions.ts` — state-returning update/payment actions, revalidation, unchanged access checks.
- `web/app/projects/client-link-action.ts` — revalidation and clearer link/revoke messages (same owner check and 30-day link).
- `web/app/projects/decision-register.tsx` — client cards and dialogs (add, edit, outcome), pagination kept.
- `web/app/projects/drawing-issues.tsx` — client cards, record dialog, owner void confirmation.
- `web/app/projects/supervisor-panel.tsx` (new) — client brief review and question-answer dialogs.
- `web/app/projects/signoff-panel.tsx` (new) — client sign-off checklist and request/record dialogs.
- `web/app/projects/edit-project-dialog.tsx` (new) — client edit dialog.
- `web/app/projects/client-link-form.tsx` — rewritten link manager with preview and revoke confirmation.
- `web/app/projects/portal-forms.tsx` — rewritten client portal panel with dialogs.
- `web/app/projects/panel-state.ts`, `dialog.tsx`, `projects.module.css` (new) — URL-driven panel hook, accessible dialog shell and scoped styles.
- `web/app/projects/new/page.tsx` — new-project route with enquiry review card and prefills. The branch's `new-project-form.tsx` was dropped when merging production: production's `NewProjectForm` in `views.tsx` already owns task facts, workflow, photo and verified enquiry intake, and now also carries the enquiry review card and title prefill.
- `web/app/projects/page.tsx` — loads open decision signals for the project list.
- `web/app/projects/decisions/page.tsx` — detailed, filterable open decisions view.
- `web/tests/projects.test.ts` (new) — 12 tests for decision impact/guidance/summary, attention ordering and links, preview links, stages, sign-off steps, project links, panel URL parsing and client link preview sanitising.
- `web/docs/area-reviews/09-projects.md` (this file).
- Migrations: none. No schema or policy change was needed.

## 4. Shared-file considerations

- `web/app/preview/page.tsx` was **not** edited. `ProjectIndex` and `ProjectOverview` keep their existing props and all new props are optional; preview computes a read-only attention list and hides edit/dialog actions. `/preview?view=projects` and `/preview?view=projects&project=sample-residential` both returned 200.
- No edits to shared CSS (`studio.css`, `business-loop.css`), `shell.tsx`, `layout.tsx`, `shell`, Today, Enquiries, Finance, Procurement, Questions, Follow-ups, Brief, Office or README. New styles live only in `web/app/projects/projects.module.css`.
- Finance (`web/lib/finance.ts`, `/finance?project=`) and Procurement (`web/lib/sourcing.ts`, `/sourcing?project=`) were only read; project panels use their existing exported helpers and links. The parallel Procurement stream was told not to edit `web/app/projects/*`; if its item anchors change, Finance links can be updated then.
- Enquiries: `/projects/new?enquiry=<id>` works with the existing Enquiries link. Creating a project sets `source_ref` and attempts `studio_set_project_enquiry`; `source_enquiry_id` can only be set when the enquiry already has a `studio_enquiries` pipeline row (foreign key), so Enquiries' `linkEnquiryProjects` reference fallback remains needed for brand-new enquiries.
- Finance recommendation to show project cost figures in the project **Project costs** panel is implemented for owners.
- No edits to `web/tests/security.test.ts`; no new migration, so the migrations test is unchanged.

## 5. Verification (run in `.worktrees/09-projects/web`)

- `npm run typecheck` — pass (exit 0).
- `node --experimental-strip-types --test tests/projects.test.ts tests/client-portal.test.ts` — 20 tests, 20 pass, 0 fail (12 new project tests + 8 existing client-portal tests).
- `npm run db:check` — pass (migrations apply cleanly, 1/1).
- `npm run build` — pass (exit 0; all routes compiled, including `/projects`, `/projects/new`, `/projects/[id]`, `/projects/decisions` and `/client/[token]`).
- Preview dev smoke check (`STUDIO_DEMO_ENABLED=true npx next dev -p 3123`, then stopped): `GET /preview?view=projects&project=sample-residential` → 200 with Needs attention, stage rail, Questions for John, Final sign-off and Linked work; `GET /preview?view=projects` → 200 with the studio projects list.

## 6. What could not be checked

- No live Supabase session or `.env.local` in the worktree, so live `/projects`, `/projects/new`, `/projects/[id]`, `/projects/decisions`, `/client/[token]` reads and every server action (create, save, decision save/outcome, drawing record/void, Supervisor answer/apply/dismiss, portal update/payment/enquiry/visibility, sign-off request/record, client link create/revoke) were not exercised against a real database in a browser. They are typechecked, built, use existing RPCs/RLS with the same checks, and pure logic is unit-tested.
- No interactive browser click-through: dialog focus return, Back/forward history, copy-to-clipboard fallbacks, mobile layout and print/long-title wrapping were reviewed in code and server-rendered HTML only.
- Real Google Calendar connection on `/projects` and the client link `/client/[token]` end-to-end flow were not run.
- Parallel Procurement work (item anchors on `/sourcing`) may add item-level deep links that the Procurement panel here does not use yet.

## 7. Suggested `web/README.md` updates

In **Projects and the Project Supervisor**:

> The project page opens with **Needs attention**: blocking and overdue decisions, brief facts waiting for confirmation, missing project facts, drawing register gaps, open snags and sign-off readiness. Each item names who must act (studio team or owner only), any due date, why it matters and the one next step. Blocking decisions come first, then items needing a check. The seven design stages appear as a compact rail with the current stage and progress in words. All forms open in accessible dialogs driven by `?panel=…` (plus `decision`, `issue` or `field`), so refresh, Back and shared links reopen the same dialog and closing returns to the same place. Validation errors keep typed input.
>
> Blank cost or programme impacts read as "to confirm"; a recorded zero reads as no extra cost or time. Staff add and edit open decisions and drawing issues; only the owner records decision outcomes, sets client payment status, records sign-off evidence and completes the project, and manages the client link. The sign-off card lists the four steps with state and waiter. Open decisions at `/projects/decisions` can be filtered to Blocking work or Overdue, and each primary action opens the exact outcome or edit dialog on its project.
>
> The project page also shows linked open tasks from Today with a prefilled "Start a task on Today" link, live Procurement totals and flagged items from `/sourcing?project=…`, owner-only Finance totals for the project (staff see an owner-only explanation and a Submit an expense link), and the client portal. The page refreshes every 60 seconds and when the tab becomes visible. Starting a project from `?enquiry=<id>` shows the source enquiry and prefills title, type, client and brief.

In **Client project page**:

> The owner can preview the client link before sharing it: the preview is built only from client-designated fields (visible updates, client-visible open decisions, stage, progress, next step, payment and sign-off). Hidden updates and decisions, internal notes, costs, supplier data, drawing issues and closed decisions never appear. The client link is a capability URL: creating a new one replaces the old URL, revoking stops it immediately, and the full link is shown only once after creation.
