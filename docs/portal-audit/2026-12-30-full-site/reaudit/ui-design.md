# Lane re-audit — UI design (`portal-ui-design`)

**Audit:** `2026-12-30-full-site` · **Lane:** UI design · **Re-audit date:** 30 December 2026
**Target:** `preview/studio-desk-redesign` at `6b9ef9e5` (fix branches `fix/ui`, `fix/perf`, `fix/security`,
`fix/accounts`, `fix/rollout`, `fix/growth` merged, runbooks committed)
**Prior lane report:** [../lanes/ui-design.md](../lanes/ui-design.md) (score 5/10)
**Contract:** [../contract.md](../contract.md)

## 1. Method actually run

- Read the contract and the prior UI lane report, then re-read the current source for every UI
  finding (UI-01..UI-19) and the related CSS: `studio.css`, `bookings.module.css`,
  `customers.module.css`, `brief.module.css`, `handoffs/handoffs.css`, `growth/growth.module.css`,
  `templates/templates.module.css`, `accounts/accounts.module.css`, `integrations/integrations.css`,
  `mfa/form.tsx`, `security/passkeys.tsx`, `growth/social/page.tsx`, `growth/dialog-shell.tsx`,
  `integrations/modal.tsx`, `accounts/view.tsx`, `quick-add/view.tsx`, `studio-feed.tsx`,
  `handoffs/document-window.tsx`, `booking/[token]/cancel-dialog.tsx`, `sign-in/page.tsx`,
  `client/sign-in/page.tsx`, `lib/signin-email.ts`, `auth-actions.ts`,
  `client/sign-in/actions.ts`, `client/[token]/page.tsx`, `client/projects/[id]/page.tsx`,
  `sourcing/share/[token]/page.tsx`, `lib/client-portal.ts`, `knowledge/page.tsx`.
- Ran read-only greps for: any `font-size`/`font` below 12 px in product CSS, inline `fontSize`
  below 12 px, `role="dialog"`/`aria-modal` overlays, `showModal` usage, hidden-column rules,
  small phone controls (`quiet`, close buttons), and `listUsers` in `/knowledge`.
- Ran focused tests: `node --experimental-strip-types --test tests/ui-accessibility.test.ts
  tests/quick-add.test.ts tests/studio-feed.test.ts` — **26 pass, 0 fail**.
- Relied on the lead's merged-tree runs (not rerun here): `npm run typecheck` pass,
  `npm run db:check` pass, full `npm test` 991/991 pass. No browser, viewport, axe, keyboard or
  screen-reader run was done by this lane (same limitation as the first audit).

## 2. Verified fixed findings

| Finding | Status | Evidence (current tree) |
| --- | --- | --- |
| UI-11 / UI-06 `.text-link` about 23 px on phones | **Fixed (source)** | `app/studio.css:1345-1349`: `@media(max-width:680px){.text-link{min-height:44px;padding-block:10px}}`; desktop rule at `:136` unchanged. Phone computed height not browser-measured. |
| UI-12 / UI-10 10 px labels | **Fixed (source + test)** | Grep for `font-size`/`font` below 12 px across `web/app/**/*.css` (excluding `preview/redesign`) returns no rows; inline `fontSize` values are 12 px or `1rem`. `tests/ui-accessibility.test.ts` scans every product CSS file and fails on sub-12 px sizes. |
| UI-13 / UI-03 Quick add, feed issue, document window lack trap/restore | **Fixed (source + test)** | `app/quick-add/view.tsx:38-74,146` (`<dialog>`, `showModal()`, `onCancel`, `returnFocus`); `app/studio-feed.tsx:82-88,205-224` (issue dialog + textarea/return focus); `app/handoffs/document-window.tsx:8-43` (native dialog, heading focus, focus return). Tested in `tests/ui-accessibility.test.ts`. |
| UI-14 / UI-04 read error shown as 404 on client token pages | **Fixed (source)** | `app/client/[token]/page.tsx:33-57` (`PortalUnavailable` with “Try again”, `portalOutcome` at `lib/client-portal.ts:41-45`); `app/client/projects/[id]/page.tsx:87-106` (`ViewerUnavailable` when `studio_client_viewer` errors; sub-panels show “temporarily unavailable”); `app/sourcing/share/[token]/page.tsx:29-50` (`BoardUnavailable` when RPC errors, 404 only for invalid/expired tokens). |
| UI-15 / UI-02 sign-in loses email on verify/retry | **Fixed (source)** | `lib/signin-email.ts` (15-minute cookie options + email normaliser); both flows set the cookie on request and clear on success (`app/auth-actions.ts:16,21`, `app/client/sign-in/actions.ts:19,24`); verify screens show “Code sent to <strong>{remembered}</strong>”, hidden email input, read-only display and “Use a different email” link (`app/sign-in/page.tsx:15-60`, `app/client/sign-in/page.tsx:18-58`). |
| UI-16 MFA setup swap loses focus/announcement | **Fixed (source + test)** | `app/mfa/form.tsx:6-43`: `useEffect` focuses `codeRef` when the setup key appears; `<p className="sr-only" role="status" aria-live="polite">{announcement}</p>` announces “Setup key ready…”. |
| UI-17 passkey Remove `aria-expanded` hard-coded | **Fixed (source + test)** | `app/security/passkeys.tsx:159-166`: `aria-expanded={confirming === passkey.id}` and `aria-controls={`passkey-confirm-${passkey.id}`}` matching the confirm form `id`; focus moves to confirm button (`:30-31`). |
| UI-18 / UI-09 social archive unwrapped / hidden column | **Fixed (source + test)** | `app/growth/social/page.tsx:138-151`: focusable `.social-archive-wrap` scroll region (`role="region"`, `tabIndex={0}`); `app/studio.css:919-923` wrapper `overflow-x:auto`, table `min-width:620px`; hidden third-column rule at `:470` is scoped to `.growth-table:not(.social-archive)` and grep finds no other `.growth-table` consumer in `app/**/*.tsx`. |
| UI-19 dialog focus lands on Close | **Fixed for listed dialogs (source + test)** | `app/accounts/view.tsx:102-124` (`heading.current?.focus()`, `tabIndex={-1}`); `app/growth/dialog-shell.tsx:20-44` (heading focus, focus return); `app/integrations/modal.tsx:42-54` (heading focus). `tests/ui-accessibility.test.ts` asserts the integrations heading focus. |
| SP-08 (extra, security lane) `/knowledge` reads Auth admin user list | **Fixed (source + test)** | `app/knowledge/page.tsx:72` now calls `db.rpc('studio_account_directory')` with an error guard; grep finds no `listUsers` or `systemClient()` in the page. |

## 3. Remaining findings

| ID | Sev | Evidence | Where | Observed vs expected | Fix |
| --- | --- | --- | --- | --- | --- |
| UI-20 | P2 | verified (source) | Phone-width controls: `app/studio.css:800,806,808,902,903`; `app/handoffs/handoffs.css:80`; `app/growth/growth.module.css:545-553`; `app/templates/templates.module.css:342-346`; `app/quick-add/view.tsx:83` (`button.quiet`, padding 0); `app/studio.css:60` (`.quiet` has `padding:0`) | Criterion 9 covers phone links **and buttons**. `.text-link` is now 44 px on phones, but several other controls stay below 44 px at phone widths: follow-up snooze summary 36 px, snooze options `.quiet` 32 px, follow-up close 34 px, notice-bar action `.button` 36 px, `.notice-clear` plain 12 px text, handoff dialog close 38×38 px, Growth/Templates dialog close 40×40 px, and icon-only `button.quiet` close controls (Quick add and similar) have no minimum size. | Add a phone-width rule giving these controls `min-height:44px` (and `min-width:44px` for icon-only close buttons), or raise their base size; verify at 390 px that rows do not break. |
| UI-21 | P3 | verified (source) | `app/brief/view.tsx:430-436` | The Brief modal now traps Tab and restores focus, but on open it focuses `[data-modal-close]` (the Close button) instead of the heading or first action; the UI-19 pattern used in accounts/growth/integrations was not applied here. | Focus `#brief-modal-title` with `tabIndex={-1}` (or the first primary action) and keep Close reachable last. |
| UI-22 | P3 | verified (source) | `app/accounts/accounts.module.css` (56 hex literals), `growth/growth.module.css` (33), `templates/templates.module.css` (19), `integrations/integrations.css` (13); `app/client/projects/[id]/page.tsx:102-103` (`studio_project_workflow_sync` RPC result not checked) | New modules still mix hard-coded hex colours and `var(--token, #hex)` fallbacks; a failed workflow-sync RPC before the viewer read is silently ignored (viewer data still loads, so no false clear). | Move repeated colours onto the shared tokens; check or record the workflow-sync error. |

No new P1, no new horizontal-overflow or hidden-data defect was found in source.

## 4. Scores (rubric: each 0–10; 10 only when every requirement is fully met with cited evidence)

| # | Criterion | Score | Evidence |
| --- | --- | --- | --- |
| 1 | Tokens / visual consistency | 9 | Shared tokens and measured status pairs documented (`web/docs/design/status-tokens.md`); typography floor now enforced in every product CSS file; new modules still contain many hard-coded hex colours/fallbacks and no visual pass was run. |
| 2 | Responsive layout 320/390/768/1440, no horizontal overflow | 8 | Breakpoints exist in all six new modules; social archive is scroll-contained (`studio.css:919-923`), no hidden columns remain; no browser measurement at 320/390/768/1440 in this audit, so overflow and the taller 44 px phone links are unverified. |
| 3 | Keyboard access, focus order, focus trap and restore | 9 | 19 files use native `<dialog>` with `showModal()`; remaining custom overlays (brief, office, mobile nav, search palettes, tour, chat, daybook prototype) contain manual Tab loops and focus return; the three previously untrapped overlays are now native dialogs. Residual: Brief modal still lands on Close (UI-21); no manual keyboard traversal run. |
| 4 | Accessible names, landmarks, headings, form labels, errors | 9 | Dialog titles/aria-labels, `role="alert"`/`role="status"` notices, labelled inputs and `autoFocus` on verify code inputs are consistent in source; no axe/screen-reader pass was run. |
| 5 | Contrast, zoom/reflow, reduced motion | 7 | Status-token pairs are measured AA in `status-tokens.md`; global reduced-motion rule exists in `studio.css`; new-module colours are not measured and no 200% zoom/reflow, high-contrast or print pass was run. |
| 6 | Loading / empty / error / disabled / success / unavailable states | 9 | Client token, named viewer and sourcing share now show temporary-unavailable with “Try again” on read errors; accounts dialogs show an explicit “could not be prepared” alert when forms fail; sign-in/verify error states and pending/disabled buttons present; only source-level verification. |
| 7 | Destructive confirmations and state clarity | 9 | Client self-service booking cancel now uses a native confirm dialog (`booking/[token]/cancel-dialog.tsx`); account park/delete (typed email), client-link revoke and passkey removal confirmations remain; no browser run. |
| 8 | Owner/staff/client role separation | 9 | Staff `/accounts` receives only directory + permissions; owner panels/controls are gated; client pages render only client-designated fields; server/RPC denial tests pass per lead run. Hosted signed-in UI check is blocked. |
| 9 | Touch targets (≥44 px phone links/buttons) and typography floors (≥12 px labels) | 8 | `.text-link` 44 px on phones (`studio.css:1347`) and no sub-12 px product CSS labels (grep + test); remaining phone buttons/close controls under 44 px (UI-20) keep this below 10. |
| 10 | Mobile tables/cards and no hidden data | 9 | Social archive wrapped and hidden-column rule no longer matches any table; sign-in keeps and shows the email through verify/retry; no browser width check. |

**Lane score = minimum = 7/10** (criterion 5). Up from 5/10.

## 5. Blocked and unverified (not passed)

- Real browser/screenshot checks at 320, 390, 768 and 1440 px (overflow, zoom/reflow, sticky
  controls, the new native dialogs in a real browser).
- Keyboard-only traversal, screen-reader pass and axe/automated accessibility run.
- Measured contrast for colours used in the new modules outside the documented status tokens.
- Hosted signed-in owner/staff/client screens (role separation in a live session).
- 200% zoom, reduced-motion, high-contrast and print checks.

## 6. Top gaps keeping this lane below 10/10

1. **Contrast, zoom and reduced-motion evidence (criterion 5, 7/10):** measure the new module
   colour pairs and run a 200%/reflow and reduced-motion check.
2. **Phone button targets (criterion 9, 8/10; UI-20):** bring snooze, notice-bar, handoff and
   dialog close buttons up to 44 px at phone widths.
3. **Responsive measurement (criterion 2, 8/10):** run the four viewport checks and record
   overflow results.
4. **Polish (UI-21/UI-22):** Brief modal focus entry and colour-token cleanup.
