# Area review 17: Integrations

Route: `/integrations` (owner only, MFA-verified) including the related owner panels for connections, email, calendar, automation, webhooks, the booking API, imports, exports and records. Date: 30 December 2026. Branch: `improvement/17-integrations` (worktree from `preview/studio-desk-redesign` at `d929dc8d`).

## 1. Audit findings

- **The page opened as a wall of forms and panels.** Mailbox routes, the webhook create form and its full API manual, and the booking API token form and its full manual were all expanded on one long scroll. The 20 connections and record tools had no groups, no summary and no jump links, so finding "where do I fix approved email?" meant reading everything.
- **Each card only said Configured or Setup required.** No card said the one next step, which environment variable (by name) was missing, or that a value was already saved in Vercel but not active until deploy. Several cards mixed two different services (mailbox routing and the receiving webhook, for example) under one badge.
- **Worker health was easy to misread.** A failed read showed "—" beside last error and sent count, and the state label alone ("Overdue", "Failed") did not say what to check. An unavailable read could look like a quiet day.
- **One-time secrets had no copy action or warning.** A new webhook signing secret and a new API token appeared as plain `<code>` in a status div. There was no copy button, no fallback when the clipboard refused, and no warning that closing the page loses the value for good.
- **Credential and security forms could lose input or act too fast.** Credential forms were `<details>` blocks that submitted through React's form `action`; a validation error reset what the owner had typed. Rotating a secret, deleting a webhook, sending a live test to a receiver, revoking a token and removing a suppression had no confirmation dialog; removing a suppression was a bare inline form.
- **Shared-variable confirmation did not say which environments.** The form only offered a generic checkbox. The Vercel helper returned one `shared` boolean and dropped the environment names.
- **No links from a state to its effect.** The page never pointed to the Today review queue for draft work, the Bookings and Projects pages that use the calendar, the delivery and suppression lists, or the exports.
- **Sync replay treated a failed read as "no rows".** The F04 replay action read one bounded page and wrote a new checkpoint even when a checkpoint or source read returned an error, advancing the cursor on missing data. The F04 panel was also expanded in the middle of the page, even when switched off.
- **Small state labels and phone layout were weak.** Webhook event chips were 10 px; the long page had no grouped anchors, and the new dialogs needed a single-column phone layout.

## 2. What changed and new ideas

### Pure status model (`web/lib/integrations-view.ts`)

- Added a catalog of the 20 integrations across seven purpose groups: **Studio data, Email, Calendar, Agents, Automation, Developer tools, Records**. Each entry holds its label, one-line purpose, environment-variable **names only** (never values), the migration to name when unavailable, effect links, and optional next-step text.
- `buildIntegrationCards(input)` derives one of five plain states per card: **Connected**, **Setup required**, **Waiting for deploy** (a value is saved in Vercel but not active yet), **Off** (deliberately switched off, such as F04 sync), or **Unavailable** (a read failed or a migration is missing). Each state gets a tone and a single next step; setup states name the missing environment variables (for example `OWN_SOURCE_DATABASE_URL` or `RESEND_SEND_API_KEY`), waiting-for-deploy says to deploy saved settings and run the check, and unavailable names the migration to apply.
- `overviewCounts` / `overviewSentence` build the at-a-glance line ("11 of 20 connected · … need the owner · … waiting for deploy · … off/unavailable").
- `workerHealthCopy` turns worker state into plain words, London time, the error categories already used by `workerErrors`, and "Emails sent today: unavailable" instead of a dash. It never says healthy when the read failed or the scheduler is not set up.
- `saveDeployCheckSteps` gives the ordered guide: **Save a change to Vercel → Deploy saved settings → Run the check** (with a connect step first when Vercel is not connected, and specific guidance for an old deployment or unavailable Vercel management access).
- `oneTimeSecretCopy` and `suppressionConfirm` provide the exact one-time warning, copy labels and the confirmation sentence naming the suppressed address.
- `variableScopes` / `resolveVariable(...).sharedWith` now name every Vercel environment a variable changes (for example `preview, production` or `custom environments`). `FieldStatus` carries `sharedWith` so the credential form says exactly what the shared confirmation will change.

### Page and components

- `web/app/integrations/page.tsx` is now organised by purpose with an **At a glance** panel, jump links, a worker health sentence and the short step guide. Failed reads are kept separate per section (usage, history, sync, webhooks, API, delivery, suppressions, worker health); a failed read is shown as Unavailable with a refresh hint, never as empty or as "—".
- Every card shows its state pill, one-line purpose, the one **Next step**, missing environment variable names (names only) and effect links: review queue and work queue on Today, Bookings, Projects, mail delivery, suppressions and exports.
- `Controls` in the new `web/app/integrations/modal.tsx`: an accessible dialog on the native `<dialog>` element with a labelled heading, close button, Escape and backdrop close, focus restore to the opener and a single-column phone layout. It is used for:
  - Vercel connection form and every credential/settings form (including the form used on `/own.site`, which gets the same dialog automatically);
  - adding a webhook endpoint, sending a test to a receiver, rotating a signing secret (with confirmation copy about queued retries), and deleting an endpoint;
  - creating an API token and revoking a token;
  - removing a suppressed address (names the address and the bounce/complaint reason).
- `web/app/integrations/form-action.ts` (`usePreservedFormAction`) submits server actions from `onSubmit` instead of the form `action` prop, so React does not reset uncontrolled fields when validation returns an error. Credential forms, Vercel connection, webhook create/edit/test/rotate, API token create and redeliver keep what was typed.
- `web/app/integrations/secret-reveal.tsx` shows a new signing secret or API token once with a **Copy** button (Clipboard API with a selection-based fallback), a live confirmation and the plain warning. Reopening a create or rotate dialog does not show the secret again.
- Mailboxes are collapsed behind **Edit mailbox routes** (opened automatically after an error), with state, next step, missing key names, a shared-scope note, test buttons, the receiving webhook action and links to delivery and Today.
- Google Calendar now shows state, next step, missing connector variable names, a **Disconnect Google** confirmation disclosure and links to Bookings and Projects; the setup manual stays in its disclosure.
- Push settings shows its state, next step, missing VAPID names and success/error feedback. Resend retry rows stay on the card and point to the Today review queue; suppression notices now appear beside the suppression list.
- Webhook and API cards keep their full manuals inside disclosures, add a Next step line and a status pill, and keep the one-time secrets out of the page until an action returns one.
- The F04 **Sync health and replay** card moved under Automation, stays collapsed unless there is a replay notice, and the replay action now checks every checkpoint/source read and refuses to write a checkpoint when a read fails (`/integrations?sync=failed#sync-health`).
- New styles live in `web/app/integrations/integrations.css` (grouped layout, overview, jump links, step list, dialog, one-time secret, 12 px minimum for meaningful chips, 44 px close/jump/touch targets on phones). No shared CSS was edited.

### Shared-file edits

- `web/lib/integration-settings.ts`: added `variableScopes` and `sharedWith` in `resolveVariable` (existing fields unchanged).
- `web/lib/vercel-integration-settings.ts`: `FieldStatus.sharedWith` filled from the resolved variable.
- `web/app/integrations/settings-fields.tsx` and `settings-form.tsx` are also imported by `/own.site`. Props are unchanged; that page now receives the same accessible modal for "Configure website connections" and the shared-scope wording.
- No edits to `web/app/shell.tsx`, `web/app/daybook/app-nav.ts`, `web/studio.css`, `web/tests/security.test.ts` or `web/README.md`. No new migration or dependency (no data changes).

## 3. Tests

- New `web/tests/integrations-view.test.ts` (8 tests): catalog/group coverage and env-name-only sourcing; connected, waiting-for-deploy, setup-required and unavailable states and messages; switched-off F04 shows Off; always-available record tools; overview counts/sentence; worker health copy for healthy, failed, stale, unavailable and unscheduled; ordered save/deploy/check guide; one-time secret warnings and suppression confirmation.
- Extended `web/tests/integration-settings.test.ts` (1 new test) for `sharedWith` environment names and `variableScopes`.

## 4. Checks run and results

- `npm run typecheck` — pass.
- `node --experimental-strip-types --test tests/integrations-view.test.ts tests/integration-settings.test.ts tests/vercel-integration-settings.test.ts tests/webhook.test.ts tests/mailboxes.test.ts tests/resend-sending.test.ts` — **27 tests, 27 pass, 0 fail**.
- Preview smoke: `STUDIO_DEMO_ENABLED=true npx next dev -p 3418`, `GET /preview?view=studio&tab=integrations` returned **200** with the Integrations sample (Integrations tab, Gmail, Google Calendar, Stripe, Supabase). The prompt URL `/preview?view=integrations` is not a valid preview route in this app: `parseDaybookRoute` accepts primary views only, so it falls back to Today; the real sample twin is `?view=studio&tab=integrations`. `GET /integrations` compiled and returned `307` (redirect to sign-in with no Supabase session). Dev log had no errors.
- `npm run build` was not run in the worktree (the lead runs the combined production build after merging, per the shared 4-core/7 GB limit). No migration was added, so `npm run db:check` was not needed.

## 5. What could not be checked

- No signed-in owner session or live Vercel/Supabase environment was available, so the real `/integrations` page was not rendered or clicked in a browser. Dialog focus order, Escape/backdrop close, focus return, clipboard fallback, preserved-field behaviour after a validation error, phone layout and axe results were checked by code review, typecheck, unit tests and the preview/demo route only.
- No live Vercel save, deploy, Resend/GitHub/Google/Vercel Connect call, webhook test delivery, API token create/revoke or sync replay was executed. The server actions and security-definer boundaries were not changed except the replay read-error check; the existing focused tests cover the Vercel allowlist, shared-scope confirmation, webhook signatures and mailbox parsing.
- The mailbox routing form still uses a redirecting server action, so a validation error reloads the page and does not keep typed mailbox addresses. Credential/settings, webhook and API token forms preserve input.

## 6. Suggested `web/README.md` updates

In **Configure integrations from the Desk**, after the existing paragraphs, add:

> `/integrations` groups every connection by purpose: Studio data, Email, Calendar, Agents, Automation, Developer tools and Records. The At a glance panel shows how many are connected, how many need the owner, how many wait for a deploy and how many are off or unavailable, plus worker health, last error category and emails sent today in plain words. Each card states one next step, names any missing environment variable (names only) and links to where the setting has its effect (Today review queue, Bookings, Projects, mail delivery, suppressions, exports). A value saved in Vercel but not yet active shows **Waiting for deploy**. The ordered guide is: save a change, deploy saved settings, then run the card's check. Credential forms and security actions open in accessible dialogs: add a webhook, send a test, rotate a signing secret, delete an endpoint, create or revoke an API token, and remove a suppressed address. A new signing secret or API token is shown once with a copy action and a warning; closing the dialog hides it. Validation errors keep the values typed. Existing values and secrets remain write-only; the shared confirmation names the Vercel environments it changes. The F04 sync replay refuses to advance a checkpoint when a source read fails.
