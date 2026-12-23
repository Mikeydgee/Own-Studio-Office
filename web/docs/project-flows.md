# Own. Interior Design — project flowcharts

Date: 22 December 2026

This document maps two flows:

- **Standard projects** — full-service Residential and Commercial work.
- **eDesign** — fixed-fee remote room design.

All three project types use the same seven portal stages in [project.ts](../lib/project.ts): Discovery, Concept, Design Development, 3D Visualisation, Client Approval, Implementation, Handover.

## At a glance

PNG: [project-flows-overview.png](project-flows-overview.png)

```mermaid
flowchart LR
  A(["Client brief"]) --> B{"Service lane"}
  B -->|"Residential or Commercial"| C["Standard project<br/>brief, consultation, proposal<br/>7 stages, handover, aftercare"]
  B -->|"eDesign"| D["eDesign<br/>brief, suitability, room survey<br/>remote design, final pack"]
  C --> E(["Completed project<br/>handover pack and aftercare"])
  D --> F(["Issued design pack<br/>package support"])

  classDef startEnd fill:#F4EFE7,stroke:#8A6F4D,color:#1F1B16
  classDef result fill:#EAF4EA,stroke:#4F7D4F,color:#1F1B16
  class A,B startEnd
  class E,F result
```

## Standard project flow

PNG: [project-flows-standard.png](project-flows-standard.png)

```mermaid
flowchart TD
  A(["Brief arrives<br/>web, email, phone or /book"]) --> B{"Slot requested?"}
  B -->|"Yes"| C["Studio confirms booking"]
  B -->|"No"| D["Reply within 2 working days"]
  C --> D
  D --> E["Paid consultation and site survey"]
  E --> F["Draft brief and check measurements"]
  F --> G{"Measurements verified?"}
  G -->|"No or conflicting"| H["Request or verify measurements"]
  H --> G
  G -->|"Yes"| I["Client confirms brief<br/>owner approves revision"]
  I --> J["Compile and issue proposal<br/>scope, fees, 2 revisions, 50/50 milestones"]
  J --> K{"Client decision"}
  K -->|"Declined"| L(["Lost - close enquiry"])
  K -->|"Accepted"| M["Record acceptance<br/>create project from enquiry"]

  subgraph STAGES["Seven portal stages - all project types"]
    direction TB
    S1["1 Discovery<br/>Brief, survey, programme"] --> S2["2 Concept<br/>Moodboards, spatial concept"]
    S2 --> S3["3 Design Development<br/>Plans, FF&E, detailing"]
    S3 --> S4["4 3D Visualisation<br/>Photoreal renders"]
    S4 --> S5["5 Client Approval<br/>Review and sign-off"]
    S5 --> S6["6 Implementation<br/>Procurement and install"]
    S6 --> S7["7 Handover<br/>Styling and completion"]
  end

  M --> S1
  S5 -->|"Changes requested"| CR["Log change request<br/>cost and time impact"]
  CR --> S3
  S7 --> Q["Close snags<br/>complete final sign-off"]
  Q --> R["Issue numbered handover pack<br/>client acknowledges exact revision"]
  R --> U["Project completed<br/>aftercare: 6-week check-in, 8-week feedback"]
  U --> W{"Open snag or complaint?"}
  W -->|"Yes"| X["Pause messages<br/>open internal service task"]
  W -->|"No"| Y["Send check-in and feedback invitation"]
  X -->|"Issue closed and contact rechecked"| W
  Y --> Z{"Explicit permission<br/>and approved policy?"}
  Z -->|"Yes"| AA["Record referral"]
  Z -->|"No"| AB(["End"])
  AA --> AB

  classDef stage fill:#F4EFE7,stroke:#8A6F4D,stroke-width:1px,color:#1F1B16
  classDef gate fill:#FFF4D6,stroke:#B08900,stroke-width:1px,color:#1F1B16
  classDef result fill:#EAF4EA,stroke:#4F7D4F,stroke-width:1px,color:#1F1B16
  classDef change fill:#EEF4FF,stroke:#4B6CB7,stroke-width:1px,color:#1F1B16
  class A,C,D,E,F,H,I,J,M,S1,S2,S3,S4,S5,S6,S7,Q,R,U,Y,AA stage
  class B,G,K,W,Z gate
  class L,AB result
  class CR,X change
```

The stage boxes match `current_stage` in the portal. Design work can overlap with procurement where the written appointment includes it. The gate that matters is a named revision approved by the client before the studio orders, issues, or commits money.

## eDesign flow

PNG: [project-flows-edesign.png](project-flows-edesign.png)

```mermaid
flowchart TD
  A(["Brief arrives<br/>signed website brief or email"]) --> B["Attachments: PDF, DOCX,<br/>PNG, JPEG or WebP"]
  B --> C["Saved as eDesign intake task<br/>staff review before AI drafting"]
  C --> D["Client chooses package<br/>Direction £295, Design Pack £595,<br/>Design + Detail £895 per room"]
  D --> E["Suitability review within 2 working days<br/>scope: standard single-function<br/>residential room up to 20 m²"]
  E --> E2["Check questionnaire, unedited room photos<br/>and measured plan: wall lengths, ceiling height,<br/>doors, windows, radiators and sockets"]
  E2 --> F{"All items complete?"}
  F -->|"No"| G["Request missing items<br/>wait for the client"]
  G -.-> E2
  F -->|"Yes"| I{"Ambiguous scope, cancellation<br/>or early start?"}
  I -->|"Yes"| J["Owner reviews evidence"]
  J --> K{"Proceed?"}
  K -->|"No"| L(["Decline, pause or confirm terms"])
  K -->|"Yes"| M["Prepare 45-minute consultation"]
  I -->|"No"| M
  M --> N["Room survey and brief<br/>dimensions, openings, fixed features"]
  N --> O["Confirm brief and package terms<br/>payment complete"]
  O --> P["Remote design<br/>concept, finishes, shopping list, approval"]
  P --> Q{"Changes requested?"}
  Q -->|"Yes, within 2 rounds"| P
  Q -->|"Approved"| R["Issue final PDF design pack<br/>2 to 3 weeks after brief and payment"]
  R --> S["Post-delivery support<br/>stated in the package"]
  S --> T(["End"])

  classDef step fill:#F4EFE7,stroke:#8A6F4D,stroke-width:1px,color:#1F1B16
  classDef gate fill:#FFF4D6,stroke:#B08900,stroke-width:1px,color:#1F1B16
  classDef result fill:#EAF4EA,stroke:#4F7D4F,stroke-width:1px,color:#1F1B16
  classDef owner fill:#EEF4FF,stroke:#4B6CB7,stroke-width:1px,color:#1F1B16
  class A,B,C,D,E,E2,G,M,N,O,P,R,S step
  class F,I,K,Q gate
  class J owner
  class L,T result
```

eDesign has no separate stage list in the portal. If an eDesign enquiry becomes a portal project, it uses the same seven stages as standard work.

## Stage reference

### Standard projects

| Step | Stage | What happens | Main outputs | Exit gate |
|---|---|---|---|---|
| Before stage 1 | Enquiry and consultation | Brief arrives from the website, email, phone or `/book`. The studio replies within two working days. The first consultation is paid and the fee is confirmed in writing first. The studio visits the site and takes measurements. | Draft brief, consultation notes, measured survey | Measurements verified; client confirms the Design brief PDF; brief revision approved |
| Before stage 1 | Proposal and acceptance | The studio compiles a proposal from the approved brief and current price policy. It covers scope, exclusions, programme, two revision rounds, fees and payment milestones. The client accepts or declines a versioned quote. | Versioned quote PDF, acceptance record, mobilisation checklist, project record | Written acceptance; project created from the enquiry |
| 1 | Discovery | Confirm the brief, site survey and programme. Record rooms, needs, budget, dates, constraints, exclusions and promises. Resolve missing or conflicting measurements before release. | Design brief, site survey, project programme | Blocking gaps closed; brief approved |
| 2 | Concept | Develop the moodboards and spatial idea for the space. | Concept board PDF | Studio and client agree the design direction |
| 3 | Design Development | Produce plans, furniture, finishes and details. Log scope changes as change requests with cost in pounds and working days. | Plans, finishes schedule, shopping list, drawing issues, change requests | Named revision ready for review; any change priced and decided |
| 4 | 3D Visualisation | Produce photoreal renders and label them with their real status, such as Design visualisation or As built. | Renders linked to the project | Renders match the approved design |
| 5 | Client Approval | The client reviews a named revision and records approval or asks for changes. Changes loop back to design. | Approval or change request for that revision | Named revision approved. An owner approval in the Approvals inbox advances the named source once; other decisions are notes only |
| 6 | Implementation | Track each item from Proposed to Sample ordered, Approved, Ordered, Delivered, Installed. Check supplier quotes, budget, deliveries and snagging. Only the owner approves orders, changes and issues. | Purchase orders, delivery checks, snagging list, client updates | Work installed; snags logged; owner approvals in place |
| 7 | Handover | Close all snags, complete final sign-off and issue the numbered handover pack. The client acknowledges the exact revision. | Handover pack, care guidance, guarantees, outstanding work, completion record | No open snags; client acknowledges the issued revision; project marked completed |
| After stage 7 | Aftercare | Send a check-in at six weeks and a feedback invitation at eight weeks from the accepted handover. Pause messages if a snag or complaint is open or the client opts out. Record a referral only with explicit permission. | Check-in and feedback drafts, service tasks, referral record if permitted | Checkpoints sent or suppressed; open issues resolved before messages resume |

### eDesign

| Step | What happens | Main outputs | Exit gate |
|---|---|---|---|
| 1. Brief arrives | The own website sends a signed brief to `/api/brief`, or the client emails the enquiry address. The Desk saves an eDesign intake task with any attachments. The client chooses a package: Own. Direction £295, Own. Design Pack £595 or Own. Design + Detail £895 per room. Order-specific terms apply. | eDesign intake task with files | Staff review before AI drafting; order-specific terms checked |
| 2. Suitability review | Start within two working days of the brief date. Check the published scope, questionnaire, unedited room photos and measured plan (wall lengths, ceiling height, doors, windows, radiators and sockets). Request missing items. Send ambiguous scope, cancellation or early-start questions to the owner. | Missing-information request or suitability decision; 45-minute consultation prepared only after this check | Scope accepted and all items present; owner decision where needed |
| 3. Room survey and brief | Use the eDesign room survey to record room and use, dimensions in mm, doors and windows, fixed features, furniture to keep, and files or checks. Confirm the brief and the purchased package terms. | eDesign room survey, confirmed brief, payment record | Brief confirmed and payment complete |
| 4. Design and revisions | Design remotely under the purchased terms. Published packages include two revision rounds. Use the studio document set: concept board, finishes schedule, shopping list, drawing issues and design approval. | Concept board, finishes schedule, shopping list, drawing issues, approval record | Client approves the design within the included rounds; delivery takes two to three weeks after brief and payment are complete |
| 5. Final result | Issue the final design pack for the room as Own-branded PDFs and provide the post-delivery support stated for the package. | Issued design pack; package support | Package deliverables need owner confirmation; installation and site supervision are not described |

## What the Desk does today

- Website and email eDesign intake creates a **task for review**. It does not create a project or quote by itself.
- The portal has no separate eDesign stage list. An eDesign project uses the same seven stages.
- **Approvals (F06) advance the named source on approve.** Approving a task, document revision, email template revision, variation or sourcing proposal updates that source once and removes it from the pending list. A stale revision is refused. Edit, request-changes, delegate and snooze decisions are notes only. Staff can prepare edit, request-changes and delegate confirmations; the owner records every decision.
- **Response deadlines (F03) advance on the scheduled pass.** The cron runner re-checks open, acknowledged and breached obligations. A deadline moves to `breached` when it passes. One in-app owner alert fires at 60 minutes before the deadline and one at breach; each threshold fires once and is stored in the alert bar, not sent by email or push.
- **Month-end close (F24) saves and reuses the run.** The action stores the month as the first day of the month in `studio_reconciliation_run.period`, so the default close no longer redirects with `notice=failed`. A repeat close with the same cutoff and source hash reuses the saved run and upserts its exceptions. F24 also loads accepted quote schedules from milestone plans, live quote invoices and accepted proposal basis, plus ledger movements between the opening and closing cash anchors. A failed accepted quote source makes the close provisional.
- **Booking attribution (J-19).** A public `/book` request stores only the first-touch channel, UTM fields, referrer host and consent record. It creates one Growth lead and one first-touch touch when a source is present. F28 counts a booking-linked lead as a consultation even when no website enquiry row exists.
- **Cron reliability (BQ-18, BQ-19, BQ-29).** Rollout sync walks every keyset page and saves the cursor after each page. A failed page keeps the last good cursor and marks the checkpoint partial. Cron checks every job error, labels rollout failures as `rollout`, and stops worker runs at a time budget with a `timeout` failure.
- **Webhook safety (SEC-01).** Delivery and test sends resolve every receiver address and refuse private or non-public addresses. Redirects are not followed.
- **Sign-in and MFA safety (UI-06, SEC-02).** The email code step keeps the normalised email and offers a way to use another email. MFA verify and enrolment attempts are throttled. A model reply without usage releases its usage reservation (BQ-21).
- **eDesign package deliverables are not specified** beyond package names, prices and revision rounds. Installation and site supervision are also not described. Confirm both with the owner before quoting them.
- The `/book` flow accepts a request only. The studio confirms the time. `/book` now excludes England and Wales bank holidays. Check requested dates against studio closures before you confirm.

## Sources

- Portal stages and project fields: [project.ts](../lib/project.ts)
- Decisions, procurement, finance and client packs: [project-workflow.md](project-workflow.md)
- Service rules and eDesign terms: [own-interior-design-uk.json](../../resources/packs/own-interior-design-uk.json)
- Public answers and timings: [question-data.ts](../lib/question-data.ts)
- eDesign intake routes: [brief/route.ts](../app/api/brief/route.ts), [mail/inbound/route.ts](../app/api/mail/inbound/route.ts)
- Brief extraction, proposals and aftercare: [f11-consultation.ts](../lib/rollout/f11-consultation.ts), [f12-proposal.ts](../lib/rollout/f12-proposal.ts), [f26-aftercare.ts](../lib/rollout/f26-aftercare.ts)
- Document and email templates: [documents catalogue](../brand/documents/Desk/catalogue.json), [emails catalogue](../brand/emails/catalogue.json)
- Open findings: [portal audit](audits/2026-12-22-portal-audit.md)
