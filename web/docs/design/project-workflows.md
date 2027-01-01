# Project workflows, stage billing and scope control

This note records the research and design behind the project workflow area: stage plans, automatic progress, stage invoices, contract revisions, the client stage view, plain-English brief and out-of-scope payment requests.

## Research basis (checked December 2026)

- **Architectural design**: RIBA Plan of Work 2020 has eight stages: 0 Strategic definition, 1 Preparation and briefing, 2 Concept design, 3 Spatial coordination, 4 Technical design, 5 Manufacturing and construction, 6 Handover, 7 Use. The template follows these numbered stages. No newer numbered UK replacement was found; RIBA guidance and secondary sources still describe the 2020 model.
- **Interior design**: There is no single mandatory UK stage list or fee tariff for interior designers (BIID publishes practice guidance, not a compulsory stage or fee scale). The template uses the common studio sequence: brief and appointment, survey and scope, concept design, developed design, technical design and tender, procurement and delivery, installation and handover, aftercare.
- **E-design only**: A remote package needs client-supplied measurements and explicit approvals before purchase. The template has six stages: remote brief and booking, client information, initial concept, layout approval, design approval, shopping list and handoff.
- **Project management**: Treated as a separate add-on service (RIBA Plan of Work includes a Project Management role, but it is not one of the stage numbers). The add-on template has six stages: mobilisation and programme, consultant and contractor coordination, tender and procurement management, site delivery and reviews, change and cost control, handover and close-out. A project can carry a primary design track and the PM track at the same time.
- **Review, approval and contingency gates**: Client approvals, appointment confirmations, surveys, tender checks and aftercare check-ins are manual milestones. Contract and fee agreement, scope, issued drawings, blocking decisions, orders, snags and handover are automatic facts read from existing project records. A stage completes only when every milestone in it is done, so approval gates cannot be skipped.

## Where the code lives

| Area | File |
| --- | --- |
| Pure rules: templates, billing groups, progress, brief draft, site checks, scope detector | `lib/project-workflow.ts` |
| Schema and RPCs | `supabase/migrations/20261229090000_project_workflow_billing.sql` |
| Server helper: install and sync | `lib/project-workflow-server.ts` |
| Desk page: stages, stage bills, contract revisions, scope check, brief, site data | `app/projects/[id]/workflow/` |
| Desk project overview summary | `app/projects/[id]/workflow/summary.tsx` |
| Client page additions | `app/client/projects/[id]/page.tsx`, `lib/client-viewer.ts` |
| Tests | `tests/project-workflow.test.ts` |

## Automatic progress and sync

`studio_project_workflow_sync` runs when a project page, workflow page or client project page loads, after a manual milestone toggle, after a contract revision is saved, and after a client review response or handover acceptance. It:

1. Reads automatic facts from project fields, agreed contracts, issued drawings, decisions, sourcing orders, snags and handover/sign-off records.
2. Marks automatic milestones done or not done.
3. Completes any active stage whose milestones are all done, logs a project activity entry, and moves the next stage to active. Each track has one active stage. A finished track is marked complete.
4. Mirrors the primary track's position into `studio_projects.current_stage` so older screens and the design context keep working.
5. Calls stage billing.

A new project installs its primary workflow at creation (the new-project form offers the four workflows and a PM add-on checkbox). Existing projects install the default interior design workflow on first load; `eDesign` projects map to the e-design workflow. `workflow_key` is stored on the project. The migration widens the old `current_stage` check from 0–6 to 0–31.

## Stage billing and paid tracking

- A contract revision is saved as `draft` or `agreed`. Only a studio owner can mark a revision `agreed`.
- Each billing group is a named collection of stages. Saving an `agreed` revision, or completing the last stage in a group, checks the latest agreed revision's fee schedule.
- When every stage in a group is complete and the latest agreed contract has a fee for that group, the system issues **one** invoice in `studio_income` for that group (reference `STG-00001` style, due date from the fee schedule) and queues **one** client email through the existing approved-mail pipeline (`studio_tasks` + `studio_outbox`).
- A group is billed at most once per project. A later agreed revision with a new group (for example the PM add-on) can bill that new group; it does not re-bill earlier groups. A draft revision never changes billing.
- The client email recipient is the first active, verified named client membership; if none exists, the revision's `client_email` is used. If neither exists, the bill is still created and the email status shows `missing_email`.
- Payment is recorded in Finance as before. The workflow page, project summary and client page read paid state from the invoice (`paid_pence`, `status`, `due_on`) and show Paid, Part paid, Unpaid, Overdue or Void. Finance links open the filtered project ledger at the invoice row.

## Out-of-scope detection and payment requests

`assessClientTaskScope` compares a new client request with the latest agreed contract scope (rooms, deliverables, exclusions, revision allowance), falling back to a locked scope baseline. It checks:

- explicit rooms or deliverables entered by staff;
- room words in the request text (longest phrase first, so "Dining Room" is reported once);
- excluded items named in the contract or request;
- extra-service patterns such as extensions, structural work, planning or building regulations, electrical or plumbing, landscaping, and project management or site services;
- revision-round requests when the allowance is used up.

The result is `in_scope`, `out_of_scope` or `unclear` with a plain-English reason. An out-of-scope task with a fee calls `studio_project_scope_request`, which records the request, raises a further-payment invoice (reference `VAR-00001` style, due in 7 days), queues a client email with the reason, and returns `payment_requested`. If no fee is entered, the workflow page asks for the fee first and raises nothing. With no agreed scope, the result is `unclear` and no charge is raised.

The detector is deterministic and keyword-based. Staff still review the result before sending a fee to a client.

Open client change requests from the client project page appear on the workflow page and are checked against the agreed scope automatically. An out-of-scope request shows its reason and a fee field to raise the payment request in one step; the server re-reads the request from the database and re-runs the check before billing. The manual scope form also accepts the number of revision rounds already used, so an overrun is detected when the allowance is reached.

## Client visibility

Named-client RPCs only; no direct table access for clients.

- `studio_client_viewer` adds `brief_summary`, `workflow` (primary and add-on tracks with stages, current stage, remaining client-facing milestones and next stage) and `site` (floor area, special considerations, planning and building regulations status).
- `studio_client_contract_bundle` returns every contract revision newest first with scope, fee schedule and body, and omits `client_email`.
- `studio_client_payment_requests` returns out-of-scope requests with their reason, amount and status.
- `studio_client_invoice_summary` now includes stage-billing and extra-payment invoices alongside accepted-quote invoices.
- `studio_project_billing_status` gives any enabled staff member the paid/unpaid state of this project's workflow invoices without exposing the owner-only Finance ledger. One `billingState` helper on the desk and client pages keeps the labels consistent.
- `studio_project_client_requests` gives staff the open client change requests without exposing private review tables.
- Multi-line brief summaries are saved with line breaks preserved; other control characters are rejected. Customer timeline labels and the legacy token portal use the new workflow stage names.

## Brief, site data and documents

- `plainBriefDraft` makes a concise, professional summary from the project record (type, client, location, rooms, area, brief, budget, target date, considerations, stage plan). Staff edit and save it on the workflow page; the saved summary appears on the client page.
- `studio_project_site_profile` stores floor area, special considerations and planning/building regulations status. `projectCheckSuggestions` prompts staff to check the area schedule, planning permission, listed building or conservation advice, building regulations, party wall, asbestos, structural engineer input, fire safety and access (commercial), and a document register. These prompts follow project type, building type and listed considerations. They are not legal or planning advice and do not check the law of a specific jurisdiction.

## Rollout notes

1. Apply `supabase/migrations/20261229090000_project_workflow_billing.sql` before deploying the app code.
2. Stage emails are queued, not sent directly. The existing approved-mail worker must run for delivery; it needs an enabled studio owner as approver and a configured Resend sender.
3. No production migration, commit, push or deploy was done as part of this work.
