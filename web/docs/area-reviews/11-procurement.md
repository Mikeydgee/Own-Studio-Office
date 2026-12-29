# Area review 11: Procurement

Route: `/sourcing` (labelled Procurement), the public client share board `/sourcing/share/[token]`, and the procurement panel on `/projects/[id]`. Staff and owner; share links and voiding stay owner-only. Date: 29 December 2026.

## 1. Audit findings

- **Next steps were hidden.** Each item card showed a status pill and a stack of facts with separate inline forms: an order form embedded on the card, text links for sample/delivered/installed, a collapsed `<details>` for editing and another for voiding. Nothing said what to do next, and forms expanding inside the grid jumped the page.
- **Missing details and flags were quiet.** Late reasons and "Supplier has not confirmed delivery" appeared, but missing supplier, price, needed date or finish had no label. An item linked to an open client decision showed `waiting` beside the decision title but did not say that ordering was waiting on that decision, and the order form was still offered.
- **Totals were static.** The four summary figures (open items, late, delivery not confirmed, committed value) were plain `<div>` boxes with no counting rule, no way to filter the board, and no indication of what the committed value included or excluded.
- **No URL state or dialogs.** `?project=` only reordered the boards and preselected the add form. Opening an item, editing it, ordering it or managing a share link had no modal or URL state, so nothing survived refresh or Back and closing could not return to the same place.
- **Share link management was a disclosure.** The link was created through a `<details>` panel. A newly created link was shown only as a relative path in component state, could not be copied reliably when the clipboard refused (it opened a new tab instead), and there was no preview of what the client sees. The client-visible boundary was only in the RPC.
- **The project link was weak.** Finance links to `/sourcing?project=<id>#project-<id>`, but the page showed every project's board with the focused one first. There were no per-item anchors. The project page's Procurement panel is a one-line description and a link.
- **Errors and empty states could look the same.** A failed items read still showed the "No products yet" empty state and a zero summary. Failed project, decision or link reads were folded into one generic notice, so a missing decision read could hide which items could be ordered.
- **Refresh was manual.** After a change the page revalidated only `/sourcing`, never the project page, and there was no timed or on-visibility refresh like Today and Handoffs have.

## 2. What changed and new ideas

### Pure helpers (`web/lib/sourcing.ts`)

Existing helpers keep their behaviour and signatures. Added:

- **Filters and URL state:** `SourcingFilter` (`all | open | late | unconfirmed | committed`), `sourcingFilterLabels`, `isSourcingFilter`, `parseSourcingFilter`, `SourcingPanel`, `parseSourcingPanel`, and `sourcingHref` to build `/sourcing` links that keep the project focus, active filter and open dialog.
- **Exact total rules:** `procurementTotalsHelp` names what each figure counts. `procurementFilterItems` / `sourcingMatchesFilter` filter the boards with the same rules as `procurementSummary` (declined and voided items never match; committed means ordered, delivered and installed).
- **Missing details:** `sourcingMissingDetails` returns plain labels (`Supplier to confirm`, `Price to confirm`, `Needed-on-site date to confirm`, `Finish to confirm`) and marks the core details needed before ordering.
- **Linked client decision:** `sourcingDecisionFlag` states the routing rule in plain words. An open, declined, withdrawn or unreadable linked decision blocks ordering before the order stage and still shows as informational once an item is ordered or later.
- **One next step:** `sourcingNextStep` returns the single next step and its primary action for every state: voided, declined, installed, blocked decision (`Open decision` linking to `/projects/<id>#decision-<id>`), add details, review and approve / review sample, record order, record delivery date, mark delivered, mark installed. It also keeps the existing stage and date rules.
- **Client-safe share preview:** `sourcingSharePreview` returns only `id, room, title, supplier, quantity, finish, status` for non-voided items, and `formatSourcingExpiry` formats the link expiry in Europe/London.

### Database (`web/supabase/migrations/20261229110000_sourcing_order_decision_guard.sql`)

- New trigger `studio_sourcing_decision_guard` calls `studio_private.sourcing_decision_guard()` before insert or update of `status`, `decision_id` or `project_id` on `studio_sourcing_items`. An item linked to a client decision can move to `ordered`, `delivered` or `installed` only while that decision is `approved` in the same project; otherwise the database raises `Record an approving outcome for the linked decision before ordering this item.`
- Existing rows and unlinked items are unaffected. Staff update grants and the owner-only `studio_void_sourcing_item` function are unchanged. Trigger execute is revoked from public, anon and authenticated. `studio_sourcing_board` was not changed, so the client board still omits needed, expected, commitment, delivery, decision, order and void fields.

### Page (`web/app/sourcing/page.tsx`)

- Keeps the member session client and existing RLS reads. Decisions are now read for every status (up to 1,000) so a linked decision that was declined or withdrawn is still resolved and shown; the add form selects only open or approved decisions.
- Resolves URL state: `?project=` (project focus), `?filter=all|open|late|unconfirmed|committed`, `?item=<id>&panel=details|review|edit|order|advance|void|share`, `?panel=share&item=<projectId>` (share dialog without changing the project focus), `?panel=add` (legacy `?add=1` still opens it).
- Separates failed reads for projects, items, decisions and share links instead of merging them. A failed items read shows an alert with a Refresh button and hides the summary and false empty state. Partial failures keep the rest usable and say what is missing.
- Adds `RefreshWorkspace` so the schedule refreshes every 60 seconds and when the tab becomes visible.

### Schedule board and buying view (`web/app/sourcing/view.tsx`)

- **Clickable totals:** the four totals are links with `aria-current`, short counting captions and an expandable "What these totals count" list. Clicking a total filters the room board and buying view; clicking it again clears the filter. A filter banner shows the active filter, the item count and Clear filter.
- **Scannable item cards:** each card leads with the status and room, the product title link, a compact line for supplier / quantity × price / finish / lead time, a line for line total, needed and expected dates, then flag chips (Late with the exact reason, Delivery not confirmed, linked decision state, missing details). The one next step is the primary button or link on the card (`Add details`, `Review and approve`, `Open decision`, `Record order`, `Record delivery date`, `Mark delivered`, `Mark installed`), with `Open item` and (for owners) `Void` links beside it. Cards keep the existing image and fallback, with `overflow-wrap: anywhere` for long titles.
- **Room board and buying view** both use the filtered visible items. The buying view groups by supplier with supplier totals, project / room / quantity, needed and expected dates, status, next-step label and line total; each title opens the item dialog. Declined and voided items stay out of the buying view.
- **Project focus keeps Finance links working:** `?project=<id>` now actually filters the board to that project, shows a "Showing project" bar with Show all projects, and keeps the `#project-<id>` section anchor. Item anchors `#item-<id>` exist for future deep links. Boards without a loaded project name fall back to "Project" instead of disappearing.
- **Voided archive** stays owner-only with the reason and a "View record" link that opens the read-only voided item.
- **Honest empty states:** no products yet, no items on this project yet, no items match the active filter (with Clear filter) and the failed-read alert are distinct.

### Accessible URL-backed dialogs (`web/app/sourcing/dialog-shell.tsx`, `item-dialogs.tsx`, `item-forms.tsx`, `add-form.tsx`, `share-form.tsx`)

- Native `<dialog>` with `showModal()`, labelled heading, focus trap, Escape and backdrop close, body scroll lock, focus return and `scroll={false}` navigation so closing keeps the list position and Back closes the dialog. Panels:
  - **Item details** — next-step box, summary with flags, full facts (supplier, finish, price and line, lead time, schedule and delivery dates, commitment, order reference, room, linked decision link, decided by, client note, void reason), product and project links, and secondary actions (Edit details, Review and approve, Record order, owner Void).
  - **Review** — Approve item, Decline, and Mark sample ordered (for proposed items) with a plain explanation of what each does; server checks unchanged.
  - **Edit details** — room, product title, supplier, price in pounds, lead time, quantity, finish, needed, expected, delivery-confirmed date and linked decision. Missing values focus automatically (delivery-confirmed first for an ordered item with no confirmed delivery, then supplier, price, needed date). Validation errors keep every typed value. A declined/withdrawn linked decision already on the item stays selectable; switching an ordered item's link to a non-approved decision is refused as well as guarded in the database.
  - **Record order** — order reference, commitment date (not future, defaults today) and expected arrival; refuses and explains when the item is not approved or the linked decision is not approved.
  - **Advance stage** — confirm Delivered or Installed, with a note when no supplier delivery confirmation date is recorded.
  - **Void item** — owner-only; owner-only note for staff; required reason and a required confirmation checkbox checked on the server too.
  - **Add product** — modal form with project, room, link, manual title, supplier, price, lead time, quantity, finish, needed date and decision; a public page that cannot be fetched no longer blocks saving: the typed details are saved by hand with notice `added-manual`, and the missing-title error keeps all entries.
  - **Share link (owner only)** — active state and expiry, a preview of the client board built only from `sourcingSharePreview` (product, quantity, finish, status) with the privacy rule stated, Create / Replace link, Revoke link behind a confirmation checkbox, and the new absolute link shown once in a read-only field with a Copy link button and manual-copy fallback message. The Desk stores only the hash, so the dialog says the link is shown once and replacing makes a new one.

### Actions (`web/app/sourcing/actions.ts`)

- Every action validate server-side and keeps typed values on validation errors (`useActionState`), and preserves the project focus and active filter on redirects.
- `orderSourcingItem` reads the item and its linked decision, refuses ordering unless the item is `approved` and the linked decision is `approved`, with a specific message for an open or non-approved decision; the new database trigger is the final guard.
- `updateSourcingItem` now edits room, title, supplier, price, lead time, quantity, finish, required dates and decision with validation, committed-date ordering checks, a price-in-pounds parser (blank means "Price to confirm") and the in-place decision checks.
- `setSourcingDecision`, `advanceSourcingItem`, `orderSourcingItem` and `updateSourcingItem` reopen the item details dialog with a notice after success; `voidSourcingItem` and `addSourcingItem` return to the board with a notice. All call `revalidatePath('/sourcing')` and `revalidatePath('/projects/<projectId>')`.
- `voidSourcingItem` requires the confirmation checkbox server-side and keeps the owner check and `studio_void_sourcing_item` RPC.
- `changeSourcingLink` revalidates `/sourcing`, requires the revoke confirmation server-side, and returns the one-time relative path for the share dialog. Owner-only share link RLS is unchanged.
- `addSourcingItem` reports `added-manual` when the product page could not be read and details were typed by hand; public HTTPS validation and safe product page fetching are unchanged.

### Styles (`web/app/sourcing/sourcing.module.css`)

- New styles for the totals, cards, chips, next-step rows, buying view, native dialogs, share preview and copy field. Public share board styles are kept. No shared stylesheet (`studio.css`, `business-loop.css`) was edited.

## 3. Files and migrations added/changed

- `web/lib/sourcing.ts` — new pure helpers listed above.
- `web/supabase/migrations/20261229110000_sourcing_order_decision_guard.sql` (new) — database trigger that blocks ordering/delivery/installation while a linked decision is not approved.
- `web/app/sourcing/page.tsx` — URL state, full decision read, split read errors, `RefreshWorkspace`.
- `web/app/sourcing/view.tsx` — client board, clickable totals, single-next-step cards, buying view, empty/error states and dialog host.
- `web/app/sourcing/dialog-shell.tsx` (new) — accessible native dialog shell.
- `web/app/sourcing/item-dialogs.tsx` (new) — item details, review, edit, order, advance and void dialogs.
- `web/app/sourcing/item-forms.tsx` — client forms and actions used inside the dialogs.
- `web/app/sourcing/add-form.tsx` — add-product form for the add dialog with manual-save guidance.
- `web/app/sourcing/share-form.tsx` — owner share dialog with preview, replace/revoke confirmation and one-time copyable link.
- `web/app/sourcing/notices.ts` (new) — shared notice wording and tone.
- `web/app/sourcing/actions.ts` — decision guard, edit fields, context-preserving redirects, revalidation and share revoke confirmation.
- `web/app/sourcing/sourcing.module.css` — new styles (existing public board styles kept).
- `web/tests/sourcing.test.ts` — 4 new tests (filters/totals, missing details, next steps and decision blocks, share preview / links / expiry) — 19 tests total.
- `web/tests/sourcing-guard.test.ts` (new) — PGlite test applying every migration and proving the decision guard blocks ordering/delivery for an open or declined decision, allows it after approval, keeps unlinked ordering, and the public board still omits schedule, decision, order and void fields.
- `web/docs/area-reviews/11-procurement.md` — this review.

No shared files were edited: `web/app/projects/*`, `web/app/finance/*`, `web/lib/finance.ts`, `web/app/studio.css`, `web/app/business-loop.css`, `web/app/shell.tsx`, `web/app/preview/page.tsx`, `web/README.md` and `web/tests/security.test.ts` are untouched. No dependencies were added.

## 4. Cross-area notes (for the orchestrator)

- **Finance:** rows link to `/sourcing?project=<id>#project-<id>`, which now filters to that project and keeps the anchor. Item cards also have `#item-<id>` anchors; Finance can append them when it has an item id if a per-item focus is wanted.
- **Projects:** the project page Procurement panel in `web/app/projects/[id]/page.tsx` is owned by the Projects stream and was not edited. Suggested panel improvement: read the project's non-voided sourcing items with the existing helper `procurementSummary(items, sourcingToday())` and show open/late/unconfirmed/committed counts plus the first next step, keeping the existing "Open schedule" link to `/sourcing?project=<id>`. Item links to decisions use `/projects/<id>#decision-<decisionId>` (the existing anchor in `decision-register.tsx`).
- **Public link:** `/sourcing/share/[token]` and its RPC were not changed; the new guard trigger does not affect client decisions (it only checks when an item moves to ordered or later).

## 5. Verification

Run in `.worktrees/11-procurement/web`:

- `npm run typecheck` — pass (exit 0).
- `node --experimental-strip-types --test tests/sourcing.test.ts` — 19 tests, 19 pass, 0 fail (15 existing + 4 new).
- `node --experimental-strip-types --test tests/sourcing-guard.test.ts` — 1 PGlite test, pass (all migrations apply, decision guard and share-board field assertions pass).
- `npm run db:check` — migrations test pass (1 pass).
- `node --experimental-strip-types --test --test-name-pattern="procurement scheduling keeps" tests/security.test.ts` — 1 test, 1 pass (existing RLS, staff edit, owner void and public board rules still hold with the new migration).
- `npm run build` — pass (exit 0; `/projects`, `/sourcing`, `/sourcing/share/[token]` and all other routes compiled).

## 6. What could not be checked

- No browser or visual pass: the worktree has no `.env.local` and `/sourcing` is sign-in protected, so the dev server could not show the live route. Dialog focus order, Back/Escape behaviour, responsive layout and the clipboard fallback were checked by code review, typecheck, unit tests and build only.
- No live Supabase round trip was exercised for adding a product with a real URL fetch, approving, ordering, editing, delivering, installing, voiding, share link create/replace/revoke, or the 60-second refresh. The database rules are covered by the PGlite tests and the existing security test; the server actions are typechecked and built.
- No real client share board was opened in a browser, and payment/email flows were not involved.
- The full `web/tests/security.test.ts` suite was not run in this worktree (shared file; not edited); only the procurement test and the migrations test were run here.

## 7. Suggested `web/README.md` updates

In **Procurement and delivery scheduling**, after the existing paragraphs, add:

> `/sourcing` groups the schedule by project and room and shows a buying view grouped by supplier. The four totals (open items, late, delivery not confirmed, committed value) name what they count and filter both views when clicked. Each item card carries one plain next step and the primary button for it: add missing details, review and approve or mark a sample ordered, record the order reference and commitment date, record a supplier delivery date, mark delivered, mark installed, or open the linked client decision. Missing supplier, price, needed date and finish are labelled. An item linked to a client decision can be ordered, delivered or installed only after that decision is approved; the database trigger `studio_sourcing_decision_guard` enforces this and the page explains the block. Owners manage the share link in an owner-only dialog with a preview of what the client sees, a replace or revoke confirmation, and a one-time copyable link shown once. Item details, editing, ordering, stage changes and voiding open in accessible, URL-backed dialogs (`?item=<id>&panel=…`) so closing keeps the filter and scroll position. A product page that cannot be read still saves the details typed by hand. The page refreshes every 60 seconds and when the tab becomes visible, and item changes also revalidate the project page.
>
> Apply [20261212900000_procurement.sql](supabase/migrations/20261212900000_procurement.sql) and then [20261229110000_sourcing_order_decision_guard.sql](supabase/migrations/20261229110000_sourcing_order_decision_guard.sql) after the finance migration. The second migration adds the linked-decision order guard.
