# Area review 16: own.site

Route: `/own.site`. Owner only. Date: 30 December 2026.

## 1. Audit findings

- **Suggestions were a wall of forms with no plain status.** Every card showed a workflow pill (`New suggestion`, `Held for later`, …), the raw evidence sentence and a generic fix line, then a row of inline forms or `<details>` blocks. There was no plain "Needs work / Held / Passed since last check" status, no "why it matters", and no statement of whether the Desk can make the change itself or whether it needs a prepared pull request linked by hand.
- **The release path was hidden.** Implement, preview ready, approve commit, review and merge on GitHub, and live deploy were never shown together. A ready preview showed a truncated commit hash only, the pull request number was not linked to GitHub anywhere, and the approved state had no visible "open the PR and merge" expectation beyond a button.
- **"Implement now" created work immediately.** The action created the work item for Nick and, for the two supported header edits with a verified connection, also opened an `own-site/` draft pull request, without ever showing the exact header change first. "Prepare draft preview" also created a pull request with no preview step.
- **Held suggestions could not be released.** Hold and dismiss only worked from `new`/`held`. A held suggestion had its Hold button disabled and no control to move it back to Needs work; it could only be implemented or hidden.
- **Connection state was all-or-nothing.** `siteReleaseConfig()` returned either a config or `null`. The page could not say which setting (repository, branch, connector UID, Vercel project, team or token) was missing, whether a value was saved in Vercel but not live yet, or whether the GitHub sign-in and Vercel project had ever been verified.
- **Scan health was vague.** A failed scan record read showed "Awaiting first completed scan" — the same as no scan — and there was no last-attempt time, no stale warning, no "check running" state and no distinction between a first check failing and a later check failing while earlier results stay on screen.
- **Dialogs, URL state and refresh were missing.** Everything happened inline or by a redirect that lost context; nothing could be refreshed, linked or returned to by URL, and the page did not refresh itself or when the tab became visible.
- **Dangerous or consequential steps had no confirmation.** Dismissing hid a check permanently across future scans on a single click. Linking a pull request did not state the branch and base rules next to the input. Approving showed only a 7-character commit.
- **No failure visibility for a missing migration.** The page selected only `last_success_at,outcome`, so adding connection fields without a fallback could have broken scan history on a database without the new migration.

## 2. What changed and new ideas

### Pure helpers (`web/lib/site-suggestions.ts`)

Existing exports are unchanged. Added:

- **Plain status and groups:** `suggestionTone`, `suggestionStatusLabel`, `suggestionGroup`, `siteSummary`, `filterSuggestions`, `sortSuggestions`, `siteFilterOrder`, `siteFilterLabels`, `parseSiteFilter`. Check results are labelled `Needs work`, `Held for later`, `In preparation`, `Waiting for preview`, `Preview ready to test`, `Approved for release` or `Passed since last check` (a cleared check says if it was held). Cleared checks stay in the queue as `Passed since last check`; dismissed checks stay hidden.
- **Why it matters and how to verify:** every `siteChecks` entry now has `why` and `verify` text beside the existing category, title and action.
- **One next step per state:** `suggestionNextStep` returns the single step, its panel and any blocker (website connection missing, GitHub sign-in not verified, preview not matching, or non-automatic change). `suggestionSupport` states plainly whether the Desk can make the two supported header edits itself or whether the change needs a linked pull request.
- **Release path:** `releaseSteps` returns the five short steps (Implement → Preview ready → Test and approve commit → Review and merge on GitHub → Live site deploys) with `done`, `current` or `todo` state for each suggestion.
- **Connection checklist:** `connectionFieldState`, `connectionFieldLabels` and `siteConnectionState` name each missing setting, a value "Saved in Vercel · deploy the Desk to use it", a value "Managed outside the Desk", and the GitHub sign-in state (`verified`, `failed` or `unverified`) with its last check time and generic failure note. No secret value is ever read into this model.
- **Scan health:** `scanHealth` separates unavailable (read failed), never checked, running, current, stale (over 36 hours), first check failed and latest check failed with earlier results retained. `formatSiteTime` uses Europe/London.
- **URL and redirect helpers:** `parseSitePanel`, `parseSuggestionCode`, `sitePageHref`, `siteReturnHref` (accepts only `/own.site` links and rebuilds them, blocking open redirects), `safePullUrl`, `shortSha`, `sitePullRules`.

### Change preview (`web/lib/site-patch.ts`)

- `sitePatchPlan` returns the exact header key, value, scope and the exact line inserted into `next.config.mjs` for the two supported edits; `sitePatchPreviewText` describes it in plain text when the current website file cannot be read.
- `sitePatchFromSource` computes the exact line-level diff from the website's current `next.config.mjs` and refuses with a plain reason when the edit is unsupported, already present or the file structure differs.
- `prepareSitePatch` and `canPrepareSitePatch` keep their existing behaviour and tests.

### Database (`web/supabase/migrations/20261230140000_site_connection_status.sql`)

- Adds `connection_checked_at`, `connection_ok` and `connection_note` (300-character limit) to `public.studio_site_scan`. They store only a time, a boolean and a short generic note: no tokens, headers, addresses or provider payloads. Existing owner-only select policy and grants are unchanged; only the service role writes them after an owner-checked connection test.

### Server actions (`web/app/own.site/actions.ts`)

- Every action accepts an optional same-page `return` value and redirects through `siteReturnHref`, so a hold, link, check, approval or connection result returns to the same suggestion and panel with the notice visible in the dialog.
- `triageSiteSuggestion` adds `restore` (held → new) and confirms the row changed; hold/dismiss still only apply to `new`/`held`. Implement now still calls `studio_request_site_work` for Nick and only tries the draft pull request for the two supported edits.
- `checkSiteGitHub` stores the verification result (boolean, time and generic note) in `studio_site_scan`; `connectSiteGitHub`, `scanSite` and all PR/preview/approval actions keep their existing server-side owner checks and re-verification of the displayed commit, branch, preview URL and PR head before approval or opening GitHub.

### Page and dialogs (`web/app/own.site/page.tsx`, `site-dialogs.tsx`, `own-site.module.css`)

- **Page:** summary tiles and filter links (All, Needs work, In progress, Held, Passed) saved in the URL; suggestions grouped by plain status; page-level scan bar with last success, last attempt, running/stale/failed states and "Run site checks"; website connection summary always visible with a Verified / Not verified / Needs setup chip; missing-migration fallback keeps scan results and suggestions usable and says which migration is pending.
- **Suggestion cards:** category, plain status chip, what we found, why it matters, one next step, any blocker, support line, and the relevant action links: Implement now, Hold for later, Move back to needs work, Don't show again, Link pull request, Prepare draft preview, Check preview status, Open preview, Approve preview, Open pull request, Review and merge on GitHub, Details. Held cards stay orange. A work item link opens `/?task=<id>#review` for Nick on Today.
- **URL-backed dialogs:** `?suggestion=<code>&panel=details|implement|prepare|preview|link-pull|approve|hold|restore|dismiss` and `?panel=connections`. Native `<dialog>` with focus trap, Escape/backdrop close, scroll lock and focus return to the card's Details link. Details shows what we found, why it matters, the fix, how the Desk can change it, connection state, verification step, work item / PR link, full commit, preview and the five-step release path.
- **Implement / Prepare dialogs:** show the exact `next.config.mjs` change first — the real diff read from the verified branch when connected, or the supported line and a plain reason when not — then the confirm button. The button explains that nothing is merged or deployed from this step.
- **Preview, approval and merge dialogs:** preview panel shows PR link, branch, full displayed commit and preview link, with Check preview status, Link a different pull request and Approve preview. Approve shows the full displayed commit and requires the "I opened the preview and tested commit …" checkbox. Review and merge opens the verified GitHub pull request.
- **Connections dialog:** checklist of every setting with Configured / Saved in Vercel · deploy the Desk to use it / Managed outside the Desk / Not configured, the Desk address, GitHub sign-in with last verified time or failure, Sign in with GitHub and Check connections buttons, and the existing `SettingsFields` form behind the dialog (advanced settings stay off the main page). A missing migration shows a clear notice instead of hiding data.
- **Refresh:** the list refreshes every 60 seconds and when the tab becomes visible while no dialog is open.
- No new dependencies. Styles live in `web/app/own.site/own-site.module.css`; no shared stylesheet was edited.

## 3. Tests

`web/tests/site-audit.test.ts` keeps the two original tests and adds eight tests covering: plain status labels and groups; filters, sorting and summary; connection field states and headline/detail wording for missing, waiting-for-deploy, unverified, verified, failed and no-origin states; scan health for unavailable, never, running, first-failed, current, stale and latest-failed; next step and blockers for every state and both support types; the five-step release path states; exact patch plan, diff and refusal reasons; URL helpers, return-link rejection of other pages and external URLs, and pull URL validation. 10 tests, 10 pass, 0 fail.

## 4. Shared-file edits

None. Files changed: `web/lib/site-suggestions.ts`, `web/lib/site-patch.ts`, `web/lib/site-release.ts`, `web/app/own.site/page.tsx`, `web/app/own.site/actions.ts`, `web/app/own.site/site-dialogs.tsx` (new), `web/app/own.site/own-site.module.css` (new), `web/supabase/migrations/20261230140000_site_connection_status.sql` (new), `web/tests/site-audit.test.ts`, `web/docs/area-reviews/16-own-site.md` (new).

## 5. Checks run

- `npm run typecheck` — pass (exit 0).
- `node --experimental-strip-types --test tests/site-audit.test.ts` — 10 tests, 10 pass, 0 fail.
- `npm run db:check` — migrations apply in order to a clean Postgres database, 1 test, 1 pass, 0 fail (includes the new migration).
- Production build was not run in this worktree, per the orchestration plan (six subagents share 4 cores and 7 GB RAM); the lead runs the combined `npm run build` after merging.

## 6. What could not be checked

- No browser or visual pass: `/own.site` is owner-only and needs a configured Supabase session; this worktree has no `.env.local` and no live GitHub/Vercel connector. Dialog focus order, Back/Escape behaviour, 320/390 px layout, the held orange styling and the copy/clipboard behaviour were checked by code review, typecheck and unit tests only.
- No live GitHub or Vercel calls: `previewSitePatch`, draft branch/PR creation, preview lookup, connection verification and the persisted connection check result were not exercised against the real website repository or Vercel project. Failure paths are caught and shown as plain messages.
- No live Supabase write: the connection-status columns are covered by the clean-database migration test only; the page's missing-migration fallback was checked by code review.
- No full `web/tests/security.test.ts` run was done here (shared file, not edited); only the migrations test was run through `npm run db:check`.

## 7. Suggested `web/README.md` updates

In **own.site website improvements**, after the existing paragraphs, add:

> `/own.site` groups suggestions by plain status: Needs work, In progress, Held for later and Passed since last check, with summary totals that filter the list. Each card shows what was found, why it matters, the one next step, whether the Desk can apply the change itself (the two supported header edits) or the change needs a linked pull request, and any blocker. The page shows the last successful check, last attempt, stale or failed checks, and a connection summary that names each missing setting and whether it is saved in Vercel but waiting for deploy. Held suggestions stay orange and can be moved back to Needs work; cleared checks remain visible as passed; dismissed checks stay hidden when a check recurs.
>
> Opening a suggestion uses a URL-backed dialog (`?suggestion=<code>&panel=…`) with the release path laid out in five short steps: implement, preview ready, test and approve the displayed commit, review and merge on GitHub, then the live site deploys. Before anything is created, **Implement now** shows the exact header line the Desk will add to `next.config.mjs` (or the real diff when GitHub is connected) and explains that nothing is merged or deployed from that step. **Prepare draft preview**, **Check preview status**, **Link pull request**, **Approve preview** and **Review and merge on GitHub** each have their own dialog; approval requires testing the exact displayed commit. Connection settings open in a dialog with a checklist of the repository, branch, connector UID, Vercel project, team, token and Desk public address. The page refreshes every 60 seconds while no dialog is open.
>
> Apply [20261230140000_site_connection_status.sql](supabase/migrations/20261230140000_site_connection_status.sql) after the earlier own.site migration. It adds the connection verification time, boolean and generic failure note shown on the page; only the service role writes them after an owner-checked test.
