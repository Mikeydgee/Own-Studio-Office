# Lane report — UI design (`portal-ui-design`)

**Audit:** `2026-12-30-full-site` · **Lane:** UI design · **Date:** 30 December 2026
**Target:** `preview/studio-desk-redesign` at `8973112d` (areas 12–17 and Accounts merged on `d929dc8d`)
**Contract:** [../contract.md](../contract.md)

## 1. Scope and methods actually run

- Static source and CSS review of the shared stylesheets (`web/app/studio.css`,
  `web/app/business-loop.css`, `web/app/daybook/daybook.css`, `web/app/daybook/app.css`,
  `web/app/today/quiet-desk.css`), the approved token notes (`web/docs/design/status-tokens.md`),
  and the layout/auth frame (`web/app/layout.tsx`, `web/app/auth-frame.tsx`, `web/app/shell.tsx`).
- Sampled the public/client routes (`/sign-in`, `/book`, `/client/[token]`, `/client/projects/[id]`,
  `/sourcing/share/[token]`, `/mfa`, `/security`) and the newer signed-in areas (`/accounts`,
  `/growth`, `/customers`, `/knowledge`, `/templates`, `/own.site`, `/integrations`) plus the
  recently improved areas (Bookings, Enquiries, Handoffs, Questions, Projects, Finance, Sourcing,
  Follow-ups, Brief, Office, Today) at source level.
- Checked the shared dialog patterns (native `<dialog>` components and legacy `role="dialog"`),
  touch-target and typography floors, table overflow handling and reduced-motion rules.
- **No browser run, no viewport screenshots, no axe scan and no screen-reader/zoom pass were done
  by this lane.** The local test suite was already running in the lead workspace, so no heavy e2e
  was started. Findings below are source/CSS verified unless marked otherwise.

## 2. Scores (rubric: each criterion 0–10; 10 = fully met with evidence)

| # | Criterion | Score | Evidence |
| --- | --- | --- | --- |
| 1 | Tokens / visual consistency | 8 | Shared palette, spacing and status tokens are documented and used; new modules mix CSS-variable fallbacks with hard-coded colours and legacy micro-label sizes remain (`studio.css:488,503,783`). |
| 2 | Responsive layout 320/390/768/1440, no overflow | 7 | Mobile breakpoints exist in every new module and most tables have `overflow-x` wrappers (`growth.module.css:381`, `accounts.module.css:391`, `own-site.module.css:504`). The social archive table has no wrapper and the global rule hides its third column on phones (`studio.css:468-474`). No new-route browser measurement ran. |
| 3 | Keyboard access, focus order, focus trap/restore | 8 | 15 areas use native `<dialog>` with `showModal`, Escape and focus return (e.g. `growth/dialog-shell.tsx:11-34`, `accounts/view.tsx:76-99`, `integrations/modal.tsx:17-45`). Quick add, the feed issue modal and the document window still lack a focus trap and focus return (UI-03). |
| 4 | Accessible names, landmarks, headings, form labels, errors | 8 | Dialog labels/titles, `role="alert"`/`role="status"` notices and labelled inputs are consistent; no duplicate page `h1` found. No screen-reader/axe pass ran; legacy custom dialogs declare `aria-modal` without trapping focus. |
| 5 | Contrast, zoom/reflow, reduced motion | 7 | Status-token pairs are measured AA in `docs/design/status-tokens.md:9-25`; global reduced-motion rule exists (`studio.css:312` area). New area colours and 200% zoom/reflow were not measured. |
| 6 | Loading / empty / error / disabled / success / unavailable states | 8 | Improved and new areas separate unavailable/incomplete from empty (verified in code and area tests; e.g. `accounts/view.tsx:235-244`, `customers/view.tsx`, `knowledge/view.tsx`). Public token pages still turn a read error into 404 (UI-04). |
| 7 | Destructive confirmations and state clarity | 9 | Native confirm dialogs for booking cancel/reschedule and account park/delete (typed email) and client-link revoke confirmation state (`projects/client-link-form.tsx:46-57`); passkeys use inline confirm with focus return (`security/passkeys.tsx:30-36`). |
| 8 | Owner/staff/client role separation | 9 | Nav gating and the staff-safe `/accounts` view hide owner controls and member security data (`accounts/view.tsx:245-273`); client pages render only client-designated fields. Source-verified only. |
| 9 | Touch targets (44 px phone) and typography floors (≥12 px labels) | 5 | Global `.text-link` has `padding:0` and no minimum height (`studio.css:136`); 89 `text-link` uses exist in the new areas alone. Only some modules add 44 px overrides (`integrations/integrations.css:81`, `own-site.module.css:609`). Meaningful 10 px labels remain (UI-10, UI-11). |
| 10 | Mobile tables/cards and no hidden data | 7 | Growth, Accounts, rollout and brief tables have horizontal scroll wrappers; the social archive hides the Posts column on phones (`studio.css:470`) and the email-verify flow loses the typed email (UI-02). |

**Lane score: 5/10** (lowest criterion, #9). Criteria #1, #3, #6, #7 and #8 are close to 10 but
still carry the specific gaps listed in §3.

## 3. Findings

| ID | Sev | Evidence | Role + route / file:line | Observed vs expected | Impact | Fix | Acceptance check |
| --- | --- | --- | --- | --- | --- | --- | --- |
| UI-11 | P2 | verified (source) | All signed-in roles; `studio.css:136`; 89 `text-link` uses in growth/customers/knowledge/templates/own.site/accounts/integrations | Phone tap targets for text links are the text height (~18–23 px) with `padding:0`; expected ≥44 px hit height or ≥24 px with spacing on phones | Frequent miss-taps on phones for primary row/card links | Add a phone media rule giving `.text-link` `min-height:44px` and vertical padding, or widen only where adjacent links sit; verify no row density break at 390 px | Computed hit height ≥44 px at 390 px for `.text-link` on `/growth`, `/customers`, `/knowledge`, `/templates`, `/accounts`; 1440 px layout unchanged |
| UI-12 | P2 | verified (source) | Signed-in roles; `mfa/form.tsx:6-43`, `security/passkeys.tsx:159`, `bookings/bookings.module.css:193-199`, `customers/customers.module.css:10`, `brief/brief.module.css:7-57` | Several meaningful labels/badges render at 10 px despite the 12 px floor in `docs/design/status-tokens.md:29` | Hard to read on phones; inconsistent with the documented type scale | Raise state/reason/badge/action labels (`kind`, `nextChip`, `.question-category`, `.question-draft-badge`, `.followup-reason`, brief action buttons) to 12 px; keep only decorative counters smaller | Computed font size ≥12 px for those classes at 390 and 1440 px |
| UI-13 | P2 | verified (source) | All roles; `quick-add/view.tsx:60`, `studio-feed.tsx:194-220`, `handoffs/document-window.tsx:18-22` | `role="dialog" aria-modal="true"` overlays have Escape (feed/document) or close button only, but no Tab trap, no background inert, and no focus return to the trigger | Keyboard users can tab behind the overlay and lose their place after closing | Move these three onto the existing native `<dialog>` pattern used by the other 15 areas (showModal, onCancel, focus-return ref) | Keyboard: open → focus inside, Tab cycles inside, Escape closes, focus returns to trigger; 390/1440 px |
| UI-14 | P1 | verified (source) | Anonymous client; `client/[token]/page.tsx:41-42`, `client/projects/[id]/page.tsx:96`, `sourcing/share/[token]/page.tsx:31-32` | A database/RPC read error is rendered as `notFound()` (404). `booking/[token]/page.tsx:44` already distinguishes an unavailable read | Clients with a valid link see a dead 404 during a temporary outage and may think access was revoked | Return a temporary-unavailable view with retry/contact when the RPC returns an error; keep 404 only for invalid/expired/revoked links | Injected RPC error renders “temporarily unavailable” with a retry; invalid token still 404 |
| UI-15 | P2 | verified (source) | Anonymous client; `sign-in/page.tsx:28-40`, `auth-actions.ts:38-52` | The verify/retry form renders an empty email field; the typed email is not carried into `?status=sent|code` | Users re-type their email after an invalid/expired code on phone | Carry the email in a short-lived cookie or query value, show it read-only with “Use a different email”, keep it on retry | Email remains filled on invalid code and after Back/refresh at 390 px; can switch email |
| UI-16 | P3 | verified (source) | Signed-in roles; `mfa/form.tsx:15-33` | After “Get setup key”, focus stays on the removed button and the new key/form is not announced | Keyboard/screen-reader users must hunt for the setup key | Focus the code input (or setup key heading) after the swap and add a polite live region | Keyboard activation moves focus into the form; live region announces setup ready |
| UI-17 | P3 | verified (source) | Signed-in roles; `security/passkeys.tsx:158-168` | Remove trigger hard-codes `aria-expanded={false}` and has no `aria-controls` | Assistive tech gets wrong expanded state | Bind `aria-expanded={confirming === passkey.id}` and `aria-controls` to the confirm form id | Expanded true while confirm open, false after cancel/close; `aria-controls` resolves |
| UI-18 | P2 | verified (source) | Signed-in roles; `growth/social/page.tsx:138`, `studio.css:468-474` | The campaign archive uses `.growth-table` without a scroll wrapper; on ≤680 px the third column (Posts) is hidden and cells `nowrap` | Phone users lose the Posts column; wide titles can push layout | Wrap in `overflow-x:auto` and remove the column-hiding rule for `social-archive`, or render stacked cards | At 320/390 px `scrollWidth ≤ innerWidth`, all five columns reachable; 1440 px unchanged |
| UI-19 | P3 | verified (source) | Signed-in roles; `accounts/view.tsx:87-100`, `growth/dialog-shell.tsx:28-34`, `integrations/modal.tsx:39-45` | New native dialogs label themselves by title (good) but several put the Close button first in DOM order, so `showModal()` lands focus on Close instead of the dialog heading/primary field | Slight extra key presses; screen readers hear “Close” first | Add `autofocus` to the first meaningful field on forms, or focus the dialog heading with `tabIndex={-1}` for read-only panels | On open, focus is on the title or first field; Tab still stays trapped; Close is last or reachable |

## 4. Prior finding recheck (`2026-12-17-production-live`)

| Prior ID | Status | Evidence |
| --- | --- | --- |
| UI-01 Client share panels lack body padding | **Fixed** | `.desk-auth .panel` heading+content spacing and standalone-panel padding (`quiet-desk.css:2031-2054, 2319-2321`); portal/account panels use these rules. |
| UI-02 Sign-in loses email on verify/retry | **Open** | Same as UI-15; `sign-in/page.tsx:28-40`. |
| UI-03 Quick add/feed/document dialogs lack focus trap/restore | **Open (reduced)** | Same as UI-13; 15 other dialogs now use native `<dialog>`, these three remain custom. |
| UI-04 Client RPC error shown as 404 | **Open** | Same as UI-14; booking token was fixed (`booking/[token]/page.tsx:44`). |
| UI-05 Cancel booking/revoke link lack confirmation | **Fixed** | Booking cancel/decline/accept use native confirm dialogs (`bookings/view.tsx:22,161-182,388-390`); client link revoke has a confirmation state (`projects/client-link-form.tsx:46-57`); account revoke/delete use dialogs. |
| UI-06 `.text-link` targets about 23 px | **Open** | Same as UI-11; `studio.css:136`; only `integrations.css:81` and `own-site.module.css:609` add 44 px mobile rules. |
| UI-07 MFA setup swap loses focus/announcement | **Open** | Same as UI-16; `mfa/form.tsx:15-33`. |
| UI-08 Passkey Remove `aria-expanded` hard-coded false | **Open** | Same as UI-17; `security/passkeys.tsx:159`. |
| UI-09 Growth tables hide columns/overflow on phones | **Partial** | New `/growth` tables use `growth.module.css:381` `overflow-x:auto` and no hidden columns; social archive at `growth/social/page.tsx:138` still uses the hidden-column rule (`studio.css:470`). See UI-18. |
| UI-10 State/reason chips 10 px | **Partial** | `studio.css:1208` raises `.handoff-status`, `.feed-state`, `.session-*`, `.task-question-state` to 12 px; `.question-category` (488), `.question-draft-badge` (503) and `.followup-reason` (783) remain 10 px. See UI-12. |

## 5. Top gaps that keep this lane below 10/10

1. **UI-11 / UI-06 touch targets** — one shared phone rule for `.text-link` (and a quick pass on
   small link-like controls in the new modules) closes the lowest score.
2. **UI-12 / UI-10 typography floor** — raise the remaining state/reason/badge labels to 12 px so
   the implementation matches `docs/design/status-tokens.md`.
3. **UI-13 / UI-03 legacy dialogs** — move Quick add, the feed issue modal and the document window
   to the shared native `<dialog>` pattern.
4. **UI-14 / UI-04 error-as-404** — show a temporary-unavailable state on public client token pages
   for read errors.
5. **UI-15 / UI-02 sign-in email carry** and **UI-18 / UI-09 social archive** — carry the email
   through verify/retry and wrap/stack the archive table at narrow widths.
6. **UI-19 focus entry** and **UI-16/UI-17** — focus the setup code on MFA reveal and bind passkey
   `aria-expanded`/`aria-controls`.

## 6. What could not be verified (blocked, not passed)

- No real browser or device pass at 320/390/768/1440 px, so no measured horizontal overflow,
  zoom/reflow or sticky-control check on the new signed-in routes (`/accounts`, `/growth`,
  `/customers`, `/knowledge`, `/templates`, `/own.site`, `/integrations`) or on the public token
  pages.
- No axe/automated accessibility run and no manual keyboard or screen-reader traversal was
  executed by this lane. Existing Playwright/axe coverage in `web/tests/e2e` covers sign-in, shell,
  security and sample workspace at loopback only, and was not rerun here.
- No measured contrast for the new area colours (only the documented status tokens are measured).
- No reduced-motion, 200% zoom, print or high-contrast-mode run.
