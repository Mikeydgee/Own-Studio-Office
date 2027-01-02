# AI drawing review delivery tracker

**Goal:** deliver all five tasks below in order, with every component implemented, tested and signed off. A task is done only when its full section is checked, the web test suite and typecheck pass, the production build passes, and the task is committed and pushed to the production branch.

**Production branch:** `own/studio-desk-web`
**Working branch:** `freebuff/6081d0e86a8f506fb132713a`
**Status values:** `[ ]` not started · `[~]` in progress · `[x]` done and signed off · `[!]` blocked (reason recorded)

## Sign-off

| Task | Scope | Code | Tests | Build | Pushed to prod | Signed off |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Vision input and room/plan reading | [x] | [x] | [x] | [x] | [x] |
| 2 | Brief interpretations and saved space records | [x] | [x] | [x] | [x] | [x] |
| 3 | England domestic regulation library and drawing check gate | [x] | [x] | [x] | [x] | [x] |
| 4 | Specification pack | [x] | [x] | [x] | [x] | [x] |
| 5 | Revision comparison, other UK nations and commercial buildings | [x] | [x] | [x] | [x] | [x] |

## Shared rules

- [x] Work only on files owned by the active task or subagent.
- [x] Add a numbered Supabase migration for every schema or function change.
- [x] Keep client data private. Use the `studio-files` bucket, signed access and row level security.
- [x] Treat image text, plans, files and model output as untrusted data.
- [x] Never call an image reading a measured fact. Only verified measurements become dimensions.
- [x] Never say a plan is compliant. Use "may not comply" or "needs checking", with the source.
- [x] Do not change the default DeepSeek model or the existing text-only path.
- [x] Run `npm run typecheck`, focused tests, `npm test` and `npm run build` in `web/` before sign-off.
- [x] Update this file after every completed component.
- [x] Commit and push each task to `own/studio-desk-web` only after its full section is checked.

---

## Task 1 — Vision input and room/plan reading

**Outcome:** DeepSeek can read client room photos and floor plans. A saved space reading is linked to a project and room. No compliance conclusion is made in this task.

### 1.1 Model input
- [x] Add an optional image input type to the shared model layer. It carries bytes, a safe media type and a short label.
- [x] Accept only JPEG, PNG and WebP images, checked by file bytes, not filename or declared type.
- [x] Send images as `image_url` content blocks with a `data:` URL. Keep text-only requests unchanged.
- [x] Allow the vision path only for a vision-capable DeepSeek model. Reject other configured models with a clear error.
- [x] Cap images per request at 8 and each image at 12 MB.
- [x] Add at least 1,100 tokens per image to the usage reservation estimate.
- [x] Add a clear provider failure reason for refused image requests.
- [x] Add unit tests for the request shape, capability check, byte checks and budget estimate.

### 1.2 Upload and storage
- [x] Add `studio_space_inputs` with project, optional room, uploader, file path, name, media type, bytes, kind and timestamps.
- [x] Kind is `room-photo` or `plan`.
- [x] Plan inputs record whether the drawing appears measured, unmeasured or unknown after reading.
- [x] Store files under `projects/<project>/space/<uuid>.<ext>` in `studio-files`.
- [x] Add row level security: staff read, owner delete, service role full access.
- [x] Add a migration with policies, indexes and grants.
- [x] Add a server action to upload a photo or plan for a project and room.
- [x] Add a server action to delete an input, owner only.
- [x] Add a private route to open an input file for signed-in staff.
- [x] Add unit tests for upload validation and migration checks.

### 1.3 DeepSeek reading pass
- [x] Add a pure schema and parser for a space reading:
  - [x] file kind, summary, observed items, services, materials, constraints, opportunities, unclear items
  - [x] room type and probable use
  - [x] plan fields: measured status, rooms, walls, openings, stairs, dimensions, scale, north arrow
  - [x] every item carries a status: seen, not visible or unclear
- [x] Store dimensions as text plus source label. Do not turn them into measured facts.
- [x] Add a server helper that loads an image, checks bytes, and runs the DeepSeek reading pass.
- [x] Use a detailed prompt for plans: measure nothing from pixels; report illegible text as unclear.
- [x] Save the reading as JSON on the input, with model, error and reading time.
- [x] Make reading failures visible to John and retryable. Do not save an empty reading as success.
- [x] Add tests for the reading parser, plan classification and rejected model output.

### 1.4 Project space review screen
- [x] Add `/projects/[id]/space-review` with a link from the project page.
- [x] Show project title, room picker, upload form and existing inputs.
- [x] Show each input with file name, kind, room, status and reading summary.
- [x] Show observed items and unclear items in separate plain lists.
- [x] Show plan classification as measured, unmeasured or unknown.
- [x] Add a "Run reading" button and a retry path.
- [x] Add owner-only delete with a confirmation step.
- [x] Follow the existing Own. page, panel and dialog patterns.
- [x] Add pure view-model tests for missing, failed and complete readings.

### 1.5 Chat image path
- [x] When an owner chat message has approved image files, send up to 4 of them to the vision model.
- [x] Include a short note for each image with its file name and attachment order.
- [x] Keep non-image files on the current text extraction path.
- [x] Update the Robin Banks prompt so it can use image readings when images are present.
- [x] Keep the "cannot see" wording only when no readable image is present.
- [x] Add a clear fallback message when the configured model cannot read images.
- [x] Add tests for chat image selection and prompt changes.

### 1.6 Task sign-off
- [x] Run focused tests.
- [x] Run `npm run typecheck`.
- [x] Run `npm test`.
- [x] Run `npm run build`.
- [x] Commit and push Task 1 to `own/studio-desk-web`.

---

## Task 2 — Brief interpretations and saved space records

**Outcome:** John gets 2–3 possible readings of the brief from the space evidence. Confirmed records are saved and reused in project tasks and chat.

### 2.1 Interpretation schema and rules
- [x] Add a pure schema for a space review with:
  - [x] project and room identity
  - [x] evidence summary
  - [x] constraints and opportunities
  - [x] two or three brief directions
  - [x] per direction: name, brief reading, layout moves, trade-offs, questions for the client
  - [x] missing information
  - [x] source input ids
- [x] Require two directions and cap at three.
- [x] Reject a review with no source inputs or with invented input ids.
- [x] Label every point with one of: seen, measured, stated in brief, assumed, regulation.
- [x] Keep unverified assumptions visible and out of client-ready wording.
- [x] Add parser tests for valid, short, long, duplicate and unsourced reviews.

### 2.2 Review generation
- [x] Add a server helper that combines:
  - [x] space readings
  - [x] project brief and rooms
  - [x] verified measurements for the room
  - [x] the UK playbook
  - [x] approved knowledge excerpts
- [x] Ask DeepSeek for JSON only, with no compliance claims.
- [x] Use the existing measurement validation rules for any dimension in the review.
- [x] Save draft reviews with model, prompt version and time.
- [x] Keep the latest confirmed review when a new draft is made.
- [x] Add tests for evidence assembly and draft validation.

### 2.3 Storage and sign-off
- [x] Add `studio_space_reviews` with project, optional room, status (`draft`, `confirmed`, `superseded`), payload, source ids, created by and confirmed by.
- [x] Add a database function for the owner to confirm a draft. It replaces the previous confirmed review for the same project and room.
- [x] Staff can read confirmed reviews. Only the owner can confirm or discard.
- [x] Add tests for confirm, supersede, staff refusal and owner-only sign-off.
- [x] Add a migration for the table, policies and function.

### 2.4 Space review screen
- [x] Add a "Brief directions" panel on the space review page.
- [x] Add a "Build review" action when at least one reading exists.
- [x] Show directions side by side with trade-offs, questions and source labels.
- [x] Show draft and confirmed states, plus the confirmed time and person.
- [x] Add owner-only Confirm and Discard actions.
- [x] Show a clear empty state and error state.
- [x] Add view-model tests.

### 2.5 Reuse in tasks and chat
- [x] Load the latest confirmed space review for a scoped project and room in task work evidence.
- [x] Add it to the worker prompt as bounded evidence. Label it as unconfirmed imagery unless a point is marked measured.
- [x] Add it to Robin Banks chat context when a project is selected.
- [x] When the owner sends new photos or plans in chat, send the images to the vision model and include the saved space readings in that reply.
- [x] Add a chat suggestion or next step to build a space review when readings exist but no review does.
- [x] Add tests for worker context, chat context and no-context fallback.

### 2.6 Task sign-off
- [x] Run focused tests.
- [x] Run `npm run typecheck`.
- [x] Run `npm test`.
- [x] Run `npm run build`.
- [x] Commit and push Task 2 to `own/studio-desk-web`.

---

## Task 3 — England domestic regulation library and drawing check gate

**Outcome:** The studio has a versioned England domestic regulation library, drawing uploads, cited checks, an owner sign-off gate before client issue, annotations and regulation advice in chat. Output is decision support, not a compliance certificate.

### 3.1 Regulation library
- [x] Add `studio_regulation_sources` with nation, building scope, use scope, topic, part, title, version label, effective date, status, official URL, summary, last checked and approval state.
- [x] Add RLS: staff read approved sources, owner manages, service role full access.
- [x] Seed approved England domestic sources for the main Approved Documents used by interior work: structure, fire, sound, ventilation, sanitation, drainage, combustion, falls and impact, energy, access, overheating, electrical and security.
- [x] Store an official GOV.UK link for each source. Do not copy long copyrighted text.
- [x] Add source search and matching by topic, keywords, nation and building use.
- [x] Add an owner UI to review and update source version and last-checked date.
- [x] Add tests for source validation, URL checks and retrieval.

### 3.2 Numeric rule pack
- [x] Add a small, cited rule pack for England domestic work. Each rule states inputs, threshold, unit, source and version.
- [x] Cover stair rise, stair going, headroom, balustrade height, escape window opening, door clear width and ventilation provision.
- [x] A rule returns `pass`, `fail`, `needs check` or `not enough information`.
- [x] Rules never run on unverified values.
- [x] Show the exact input value, limit and source with every result.
- [x] Add unit tests for pass, fail and missing-input cases.

### 3.3 Regulation advice in chat
- [x] Detect regulation questions in Robin Banks chat.
- [x] Retrieve up to 4 matching approved sources and include short summaries with version labels.
- [x] Tell the model to cite the source label and version, use cautious wording and ask for nation, building use and work type when missing.
- [x] Add a clear "not in the library" reply path. Do not invent a rule.
- [x] Add tests for routing, citations and missing-jurisdiction refusal.

### 3.4 Drawing uploads
- [x] Add `studio_drawing_files` linked to an existing drawing issue, with project, revision, file path, name, media type, bytes, check status and uploaded by.
- [x] Accept PDF, JPEG, PNG and WebP up to 25 MB.
- [x] Verify PDF and image signatures by bytes.
- [x] Store files under `drawings/<project>/<uuid>.<ext>`.
- [x] Add staff read and owner delete policies.
- [x] Add upload, delete and private preview actions and routes.
- [x] Link drawings from the project drawing issue list.
- [x] Add tests for upload validation and migration checks.

### 3.5 Drawing check
- [x] Add `studio_drawing_checks` with drawing file, status (`queued`, `running`, `complete`, `failed`, `signed-off`), findings JSON, summary, model and timestamps.
- [x] Add `studio_drawing_findings` rows with severity, topic, finding, why it matters, suggested action, source label, source URL and confidence.
- [x] Read image drawings with the vision pass and PDF drawings with extracted PDF text. Extract PDF text only when a text layer exists; keep the image path for visual reading where supplied.
- [x] Run matching numeric rules when values exist on the drawing.
- [x] Ask DeepSeek for only evidence-backed findings, each tied to a source in the library or stated as a drawing quality issue.
- [x] Separate building regulation flags from drawing quality flags.
- [x] Validation rejects findings with no topic, no action or an unknown source.
- [x] Save failed checks as failed, with a retry path. Never fail open.
- [x] Add tests for findings parsing, rule merge, duplicate removal and failure handling.

### 3.6 Pre-issue gate
- [x] A drawing file starts unchecked and cannot be issued to the client until its check is complete and the owner has signed it off.
- [x] High-severity open findings block sign-off until the owner records a reason or marks the finding resolved.
- [x] Owner override records who, when and why.
- [x] Staff can read checks and findings but cannot sign off or override.
- [x] Add a server gate that blocks issued documents and client publication for a project with an unchecked or blocked active drawing.
- [x] Call the gate from the document issue action and the client publication path that carries drawings.
- [x] Show the gate state on the project page and drawing screen.
- [x] Add tests for blocked send, owner override, staff refusal and clear pass.

### 3.7 Annotations
- [x] Add `studio_drawing_annotations` with drawing file, x and y in 0–1000, kind (`issue`, `question`, `check`, `note`), text, status and author.
- [x] Validate coordinates and text length.
- [x] Show the drawing with an overlay of numbered markers.
- [x] Owner and staff can add a mark by clicking the drawing and typing the note.
- [x] Owner can edit, resolve or delete a mark.
- [x] Add an export route that creates a flattened PDF copy with markers and a legend. Keep the original unchanged.
- [x] Add tests for bounds, PDF output and revision link.

### 3.8 Regulation and drawing screen
- [x] Add `/projects/[id]/drawings` with drawing upload, checks, findings and annotations.
- [x] Add `/knowledge/regulations` or extend Knowledge with the regulation library.
- [x] Add clear wording: "Decision support. Check with building control or an approved inspector."
- [x] Add empty, failed, loading and complete states.
- [x] Add view-model tests.

### 3.9 Task sign-off
- [x] Run focused tests.
- [x] Run `npm run typecheck`.
- [x] Run `npm test`.
- [x] Run `npm run build`.
- [x] Commit and push Task 3 to `own/studio-desk-web`.

---

## Task 4 — Specification pack

**Outcome:** John can generate, edit, approve and export a specification pack from approved project and material data.

### 4.1 Material library
- [x] Add `studio_materials` with project (optional), name, supplier, code, finish, fire rating, fire source, slip rating, slip source, care notes, installation notes, source URL and approval state.
- [x] Only approved material records can enter a specification pack.
- [x] Add owner CRUD and staff read access.
- [x] Add validation for ratings, URLs and text lengths.
- [x] Add tests for validation and approval state.

### 4.2 Spec generation
- [x] Add a pure pack builder with sections:
  - [x] project and revision information
  - [x] drawing and space references
  - [x] finishes and materials schedule
  - [x] technical specification
  - [x] contractor installation notes
  - [x] exclusions, assumptions and open information
- [x] Pull sourcing items from the project schedule, excluding voided items.
- [x] Pull confirmed space review and verified measurements when present.
- [x] Include material ratings only from approved material records with a source.
- [x] Mark every unknown item "to confirm". Never invent a rating, product code or dimension.
- [x] Add optional DeepSeek drafting for plain technical and installation text. Deterministic output must still work without the model.
- [x] Add tests for every section, exclusions, voided items and unapproved material removal.

### 4.3 Storage and approval
- [x] Add `studio_spec_packs` with project, version, status (`draft`, `approved`, `superseded`), payload, sources, created by, approved by and timestamps.
- [x] Owner can generate, edit and approve. Staff can read.
- [x] Approving a new pack supersedes the previous approved pack for the project.
- [x] Block approval when a required source is missing or contains an unresolved assumption without a warning label.
- [x] Add tests for approval, supersede and staff refusal.
- [x] Add a migration for tables, policies and functions.

### 4.4 Specification screen and PDF
- [x] Add `/projects/[id]/specification`.
- [x] Show draft packs, approved pack and source list.
- [x] Add owner controls to generate, edit each section, approve and archive.
- [x] Add a clean print/PDF export using `pdf-lib` with page numbers and a draft or approved stamp.
- [x] Link the specification from the project page.
- [x] Add empty, failed and complete states.
- [x] Add tests for the PDF output and screen view models.

### 4.5 Task sign-off
- [x] Run focused tests.
- [x] Run `npm run typecheck`.
- [x] Run `npm test`.
- [x] Run `npm run build`.
- [x] Commit and push Task 4 to `own/studio-desk-web`.

---

## Task 5 — Revision comparison, other UK nations and commercial buildings

**Outcome:** The studio can compare plan revisions, carry forward annotations, and use regulation packs for Wales, Scotland, Northern Ireland and commercial buildings.

### 5.1 Revision comparison
- [x] Compare two drawing files for the same project.
- [x] Produce an added, removed and changed list for rooms, dimensions, openings and drawing labels.
- [x] Compare two space readings when no drawing files exist.
- [x] Show missing revisions and identical revisions clearly.
- [x] Add tests for added, removed, changed and empty comparisons.

### 5.2 Annotation carry-forward
- [x] When a new revision is checked, copy open annotations to the new drawing.
- [x] Match marks by nearby room label, kind and similar text.
- [x] Mark copied marks as carried and unmatched old marks as stale.
- [x] Keep the old drawing and its marks unchanged.
- [x] Add tests for matched, unmatched and resolved marks.

### 5.3 Other UK nations
- [x] Add regulation sources for Wales, Scotland and Northern Ireland. Store official devolved government links and version labels.
- [x] Add matching by nation. Never use an England source for another nation.
- [x] Expand jurisdiction labels if needed while keeping existing stored values valid.
- [x] Add playbooks for each nation that point to the correct handbook or approved document set.
- [x] Add tests that prove England sources never answer a Scottish, Welsh or Northern Irish question.

### 5.4 Commercial and wider building inputs
- [x] Add optional design input fields: building use, work type, storey count and building height.
- [x] Add commercial building use checks: access, escape, fire safety, ventilation and sanitation topics.
- [x] Keep house-only rules out of commercial checks.
- [x] Ask for missing building use or height when a rule needs it.
- [x] Update the design inputs form, validation and RPC.
- [x] Add tests for commercial rules, missing height and house-only exclusion.

### 5.5 Revision and multi-nation screen
- [x] Add a revision comparison panel on `/projects/[id]/drawings`.
- [x] Show carried-forward and stale annotation counts.
- [x] Update the regulation library screen to filter by nation and building use.
- [x] Show the active regulation pack on the project design context page.
- [x] Add tests for the view models.

### 5.6 Task sign-off
- [x] Run focused tests.
- [x] Run `npm run typecheck`.
- [x] Run `npm test`.
- [x] Run `npm run build`.
- [x] Commit and push Task 5 to `own/studio-desk-web`.

---

## Final release sign-off

- [x] All five tasks marked done in the sign-off table.
- [x] All checklist items checked.
- [x] Full `npm test` passes in `web/`.
- [x] `npm run typecheck` passes.
- [x] `npm run build` passes.
- [x] Tracker has no open item.
- [x] Production branch contains all five task commits.
- [x] Any required production database migration and environment step is recorded here.
  - Task 1: `web/supabase/migrations/20270101125000_space_vision.sql` applied to production Supabase project `uxfiadudskvwpvwztozo` on 2027-01-02. It was renamed from `20270101090000_space_vision.sql` so every migration version is unique next to `main`'s Slack migration.
  - Task 2: `web/supabase/migrations/20270102090000_space_reviews.sql` applied to production on 2027-01-02.
  - Task 3: `web/supabase/migrations/20270103090000_regulation_library.sql` and `web/supabase/migrations/20270103091000_drawing_review.sql` applied to production on 2027-01-02.
  - Task 4: `web/supabase/migrations/20270104090000_specification.sql` applied to production on 2027-01-02.
  - Task 5: `web/supabase/migrations/20270105090000_revision_carry_inputs.sql` and `web/supabase/migrations/20270105091000_devolved_nation_sources.sql` applied to production on 2027-01-02.
  - Production screen: `own-studio-desk.vercel.app` serves production deployment `dpl_HgGozSMduuLT7H3uNKRiQ3Su9MbN` built from `main@658bea23`, promoted on 2027-01-02. Vercel builds production from `main`, so the release was merged with `main` and pushed to both `main` and `own/studio-desk-web`.
  - Production fix: `web/supabase/migrations/20270105092000_scotland_source_fill.sql` applied to production on 2027-01-02. It restored four Scotland sources (domestic and commercial sanitation and access) that the devolved seed dropped on a unique-key clash. The library now has 35 sources: England 13, Wales 5, Scotland 10 and Northern Ireland 7.

## Delivery log

| Date | Task | Commit | Prod push | Check result |
| --- | --- | --- | --- | --- |
| 2027-01-01 | Tracker created | pending | not yet | draft |
| 2027-01-01 | Task 1 complete | d70193f8 | pushed to own/studio-desk-web | 1130 tests pass; typecheck and build pass |
| 2027-01-01 | Task 2 complete | 1c835982 | pushed to own/studio-desk-web | 1149 tests pass; typecheck and build pass |
| 2027-01-01 | Task 3 complete | 404f3eaf | pushed to own/studio-desk-web | 1182 tests pass; typecheck and build pass |
| 2027-01-01 | Task 4 complete | 9d03a515 | pushed to own/studio-desk-web | 1201 tests pass; typecheck and build pass |
| 2027-01-01 | Task 5 complete | 2534ffb3 | pushed to own/studio-desk-web | 1234 tests pass; typecheck and build pass |
| 2027-01-02 | Production rollout | 658bea23 | promoted dpl_HgGozSMduuLT7H3uNKRiQ3Su9MbN on own-studio-desk.vercel.app | 7 migrations applied in order (35 regulation sources seeded); typecheck, build and 1265 tests pass; deploy promoted to production |
