# Own. Studio Desk for the web

A private web adaptation of the Own. desktop fork. Robin Banks coordinates Client & Briefs, Project Supervision, Finance & Bookkeeping and Digital & IT. Staff can open a task from Today or create one from a website enquiry reference. Model output appears in a review next to the original brief. The owner can approve the exact recipient, subject and message for sending.

## Run locally

Work from `web/` on Node 24 (use `nvm use` here); the repository root selects the desktop toolchain.

```sh
npm ci
npm test
npm run typecheck
npm run build
STUDIO_DEMO_ENABLED=true npm run dev
```

Open `/preview` on the development server for a sample-only walkthrough. Production builds return 404 for this route even when the sample flag is set. The real routes require a configured Supabase project and staff account. The fixture never reads the database and turns off when the studio Auth settings are present.

The Office tab shows each role's desk with its current task, plain state, workload and review deadline. Open a desk (`?desk=<agent>`) to see all of that role's open work, what each item waits on, its next step and an expandable brief preview. From there you can open a task in Today or add a task for that role without leaving Office. Desks flag roles that are overloaded (four or more open tasks), reviews that are overdue, and delayed drafts with the reason. Finance stays visible only to owners; staff do not see Justin Thyme's desk, finance work or the finance form. A running draft gets a remaining-time estimate once its role has at least three usable completed drafts from the past 30 days; otherwise the desk says an estimate is not ready instead of guessing. New tasks appear on Today and on the right desk straight away.

## Set up Supabase and Vercel

1. Create or select a **dedicated Studio Desk** Supabase project. Apply the numbered [Studio Desk migrations](supabase/migrations) using the workflow below. They create the Desk tables, explicit Data API grants, row policies and queue functions. It does not alter any existing Own. website tables.
2. In Supabase Auth disable public signup and set the **Magic Link** email template to the [Studio Desk sign-in code template](supabase/templates/magic-link.html), which uses `{{ .Token }}`, `{{ .Email }}` and `{{ .SiteURL }}`. The local Supabase configuration already points to this file. For a hosted project, set the subject to `Your Own. Studio Desk sign-in code` in Authentication email templates, and set the Site URL to the public Desk origin so the sign-in links and logo images resolve. Configure custom SMTP with the verified Resend sender (`smtp.resend.com`, port 465, username `resend`, sender `desk@ownsupport.co.uk`, sender name `Own. Studio Desk`); the password is a Resend API key. Supabase’s built-in test sender only reaches eligible organisation members. Add named users from the Auth dashboard. Grant membership in the SQL editor using their verified Auth user IDs:

   ```sql
   insert into public.studio_members (user_id, role)
   values ('00000000-0000-0000-0000-000000000000', 'owner');
   ```

   Replace the UUID with the actual Auth user ID. Use `staff` for workspace access without Finance or sending privileges. The first sign-in prompts for an authenticator. To withdraw access, set that user's `enabled` flag to `false` and revoke their Auth sessions. Configure a short Auth access-token lifetime appropriate for staff use.
3. Import this fork into Vercel as a **separate project**, with **Root Directory `web`**, Node.js **24.x**, and a plan that permits commercial use. See the scheduler note below for the Hobby daily-job limit. Configure the intended branch and domain. Verify the setup with staging credentials before pointing the domain at the live deployment.
4. Set the variables from [.env.example](.env.example) in Vercel. The dedicated project's URL and publishable key are used by the server to act as the signed-in user. Put `SUPABASE_SECRET_KEY`, model and connector credentials, and webhook secrets in Vercel's sensitive variables. Keep them out of source, browser variables and logs. Assign production credentials to Production only. Generate a separate random secret of at least 32 characters for each webhook or cron purpose.

`SUPABASE_SECRET_KEY` permits background jobs to update Desk state. It is a high-privilege credential for the **dedicated Desk project**. Provide the existing Own. database through the read-only connection below.

### Configure integrations from the Desk

Bootstrap Vercel management once for the dedicated Desk project. Enable Vercel’s system environment variables and deploy from source. On the current Desk domain, sign in as an MFA-verified owner and open **Integrations → Vercel settings**. Enter a team-scoped Vercel access token that can read the deployment, edit project variables and redeploy. Enter the team ID if the form asks for it. The Desk verifies the project and saves the token as Sensitive in its Vercel **Production** environment. On the separate staging project, **Production** is the staging site’s stable domain. [Vercel access tokens](https://vercel.com/docs/rest-api#creating-an-access-token)

Sign in to the current Desk domain as an MFA-verified owner and open **Integrations → Configure**. Enter the settings you want to update and select **Save to Vercel**. Blank fields keep existing values. Existing values are write-only in the Desk, and secrets are saved as Sensitive in Vercel. The app confirms before updating a variable shared across environments and preserves its scope. Choose **Deploy saved settings** to rebuild the current source deployment with the saved settings. A prebuilt deployment requires a new source deployment from Vercel.

The Desk validates new Supabase keys against its current Auth project. A manual key for a Marketplace-managed Supabase setting is written to a Desk override variable so Vercel can keep syncing the original. The Own. enquiry connection accepts the dedicated read-only role on a hosted Supabase endpoint. Provider-side steps, such as setting the hosted Supabase email template, verifying a Resend sender and registering webhook destinations, take place in the provider account. The Mem0 section saves credentials for agent memory. The short facts from the chat, agent tasks and owner approvals go to Mem0 under one stored desk owner scope, so a different owner's chat cannot move the shared memory. Each fact records the agent, area, subject and approval state, and every agent can read the shared memory. Project tasks read only studio-wide facts, facts for their own project and facts for their own customer. Pending facts are retried on every worker run. Questions, documents and attachments stay in the Desk.

#### Provider sign-in

**Log in with Supabase** uses the Supabase Management API consent page. In your Supabase organisation, register a project-scoped OAuth app with **Secrets Read** and the HTTPS redirect URL shown under **Supabase OAuth app setup**. The redirect path is `/integrations/supabase/callback` on the current Desk domain. Save its client ID and secret in the Desk, then deploy the saved settings. On the consent page, select only the current Desk project. The Desk reads the selected project's existing modern keys, validates them, and saves them as Sensitive overrides for the current Vercel production environment. Deploy the saved settings to activate them. [Supabase OAuth apps](https://supabase.com/docs/guides/integrations/build-a-supabase-oauth-integration)

**Connect Mem0 via Vercel** and **Connect Resend via Vercel** open each provider's hosted Marketplace setup. Select the intended Desk project when connecting the resource, then deploy. The Desk recognises the Marketplace `MEM0_API_KEY` in addition to its manual Mem0 settings. Outbound email can use the Marketplace `RESEND_API_KEY` or the dedicated `RESEND_SEND_API_KEY`, together with a verified sender. Configure the Resend receiving key and webhook signing secret in **Email intake**. [Mem0 hosted setup](https://docs.mem0.ai/integrations/vercel) · [Resend hosted setup](https://resend.com/docs/guides/vercel-marketplace-integration)

**Log in with Resend** connects an existing Resend workspace for send-only access. In Vercel Connect, create a custom OAuth connector using Resend's authorization server (`https://api.resend.com`) and enable authorization code with PKCE. Register the HTTPS redirect URL that Vercel Connect supplies with the Resend OAuth client. Set `emails:send` in both the client registration and connector, use the client authentication method registered with Resend, and link the connector to the Desk project's Production environment. Keep the OAuth client credentials and the grant in Vercel Connect. [Vercel Connect authentication](https://vercel.com/docs/connect/concepts/authentication) · [Resend OAuth](https://resend.com/docs/guides/building-a-resend-oauth-client)

In the Desk's **Approved email → Resend OAuth setup**, save the connector UID (`oauth/…`) and your Desk owner user ID, then deploy. Sign in with Resend, choose the workspace with the verified sender, and select **Check Resend connection**. The check requests a sending token and sends no email. Save OAuth sending mode when the approval queue is empty, pause new approvals until the next deployment completes, and use the same Resend workspace on both sides of a switch to preserve delivery idempotency. OAuth applies to approved email and owner notices. Receiving credentials and the webhook stay in **Email intake**. To revert, verify that the saved sending key is for the same Resend workspace, save API key sending mode and deploy. To retire a grant, revoke it in the provider or Vercel Connect. Use separate connectors for staging and live workspaces.

**Log in with Google** connects a single calendar to the Projects page and the booking diary. Create a Google connector in Vercel Connect and give the Desk project access in Production. Set the connector’s Google Calendar scopes to `calendar.events.owned.readonly` for project events, `calendar.events.owned` for creating and removing booking events, and `calendar.events.freebusy` for public booking availability. The free/busy scope checks availability without exposing event details; it does not grant calendar writes. Reconnect Google after changing the scopes and run **Check calendar access** in Integrations. A failed or incomplete availability check is not an empty diary. In Google Calendar, create a separate studio calendar owned by the account that will grant access. Under **Settings and sharing → Integrate calendar**, copy its `@group.calendar.google.com` ID. In Studio Desk's **Integrations → Google Calendar**, save the connector UID (`google/…`), your Desk owner user ID and the calendar ID, then deploy. Sign in with Google and select **Check calendar access**. Use a separate test calendar and connector for staging. [Vercel Google connector](https://vercel.com/connect/google) · [Google Calendar scopes](https://developers.google.com/workspace/calendar/api/auth)

Projects shows up to eight event titles and times from the next 30 days to signed-in Desk staff and owners. The read is limited to the configured studio calendar. Private, confidential and cancelled events are omitted. Calendar data is requested on demand for the staff view and is excluded from Desk storage, agent prompts and public project links. Keep details suitable for staff sharing on the selected calendar. To end access, use **Disconnect Google** and revoke the app's access in your Google account if the provider grant remains active.

## Sign-in security: sessions and passkeys

Every signed-in member can open **Settings → Security** (`/security`). The page lists that member's own live Auth sessions with the browser and operating system from the user agent, the last network location, the IP address, the sign-in time, last activity and whether two-step verification is complete. **Sign out this session** ends any other listed session. The current window has no sign-out control on this page. A revoked session fails its next request even if its access token has not expired: `requireMember` and the polling API routes check that the `session_id` claim still exists in `auth.sessions`. Apply [20261215220000_auth_sessions.sql](supabase/migrations/20261215220000_auth_sessions.sql). It adds a private metadata table and four `security definer` functions: `studio_auth_session_touch`, `studio_auth_session_active`, `studio_auth_session_list` and `studio_auth_session_revoke`. The functions act only for `auth.uid()` and refuse callers outside an enabled member with `aal2`. Location is approximate. City, region and country come from Vercel's edge headers, are stored only on Vercel deployments, and show as “Location not recorded” elsewhere. Supabase Auth has no admin API to list or revoke one session by id, so the migration reads and deletes only the caller's own `auth.sessions` rows.

**Passkeys** use Supabase Auth's WebAuthn support. On `/security`, an MFA-verified member can add a passkey, rename it and remove it. On `/sign-in`, **Sign in with a passkey** replaces the email code. Passkey sign-in creates an `aal1` session with `amr: passkey`, so an account with two-step verification still enters its authenticator code on `/mfa`. Turn passkeys on for the Supabase project before staff use them:

1. Open **Authentication → Passkeys** in the Supabase dashboard and enable **Enable Passkey authentication**.
2. Set **Relying Party Display Name** to `Own. Studio Desk` and **Relying Party ID** to `own-studio-desk.vercel.app` (or the stable custom domain). Keep this ID stable: changing it makes every existing passkey unusable.
3. Add the allowed origins, for example `https://own-studio-desk.vercel.app` and each staging or preview origin that should accept passkeys. HTTPS is required except on loopback addresses. Changing the origin list does not move existing credentials; changing the RP ID does.
4. Test one add, sign-out and passkey sign-in on staging before rolling it out. The same settings can be set with `PATCH /v1/projects/{ref}/config/auth` and `passkey_enabled`, `webauthn_rp_display_name`, `webauthn_rp_id` and `webauthn_rp_origins`.

To recover an account that has lost both its authenticator and passkeys, follow [the auth recovery runbook](docs/runbooks/auth-recovery.md). An owner can remove a member’s passkeys and end their sessions in **Integrations → Access review** (`/integrations/access`), or an administrator can remove the stale factors in the Supabase dashboard (Authentication → Users). The member then signs in by email code and enrolls again. The [passkey rollout runbook](docs/runbooks/passkey-rollout.md) lists the exact Supabase fields, the rollback steps and the staging contract check (`npm run auth:contract`). Passkey support in hosted Supabase is still marked experimental. Operator guides for [backup and restore](docs/runbooks/backup-restore.md), [incident response](docs/runbooks/incident-response.md), [data retention](docs/runbooks/retention.md) and [performance, measurement and alerting](docs/runbooks/performance-and-alerting.md) are indexed in the [runbooks](docs/runbooks/README.md). Each marks the hosted steps and drills that only the owner can run.

Apply the follow-on security migrations in order:

- `20261216100000_security_events.sql` — private `studio_security_events` history recorded by a member only for their own account. `/security` shows the latest 20 changes (sign-outs, passkey changes, refused sessions). Detail never stores tokens, cookies, codes or raw user agents.
- `20261216110000_auth_throttle.sql` — per-address, per-action sign-in limits keyed by a hash, never a raw IP. Email requests, code checks and passkey calls return “Too many attempts” after the limit. If `TURNSTILE_SECRET_KEY` and `NEXT_PUBLIC_TURNSTILE_SITE_KEY` are set, the sign-in form also requires a Cloudflare Turnstile check.
- `20261216120000_owner_access.sql` — owner-only member list, member sessions, end-all-sessions and enable/disable actions. An owner cannot disable themselves or the last enabled owner. Disabling a member ends all of their sessions.
- `20261216130000_session_meta_retention.sql` — session metadata (user agent, IP, city, region, country, first and last seen) is kept for 90 days for sessions that no longer exist and is pruned by the daily cron. Live session metadata is never pruned.
- `20261216140000_revoke_other_sessions.sql` — one call signs out every session except the current window. `/security` offers it with an inline confirmation.
- `20261216150000_security_alerts.sql` — dedupes security notice emails to one per event per member per five minutes and raises one in-app owner `security_alert` after five failed security checks in ten minutes.

Security changes send one plain email to the member through the approved Resend sender (passkey added, renamed or removed; a session signed out). A failed email never undoes the action. The daily cron also sends the owner a weekly access digest on London Mondays when something changed; it links to `/integrations/access`. Passkey removal uses an inline confirmation, and members who are not owners are told to ask the owner when passkeys are disabled.

## Account management

**Studio → Accounts** (`/accounts`) brings members, permissions, project access, client links and account security into one page. Staff can open the page and see the staff-safe member directory with each role and a plain-English permission summary. Management, last sign-in, sessions, failed attempts, anomalies, client access and client-link previews are visible to the MFA-verified owner only, and every owner action is refused server-side for staff.

An owner can **Add a member** by email and role. The Desk creates a confirmed sign-in identity without sending any email; the member can request an email code at `/sign-in`, or the owner can queue an access email from the member card. **Send access email**, **Resend access email**, **Urgent alert** and the client access email all open an exact-email preview with the recipient, subject and body. Queueing creates one review task and one approved `studio_outbox` row with the owner's approval; the existing worker sends the message. Nothing is sent directly, and the page says when outbound email is not configured.

**Park account** disables sign-in at once, records an owner-only reason and ends every session. **Restore account** reverses it. **Delete access** removes every client project grant, ends every session and deletes the studio membership row, then removes passkeys and tries to delete the Auth identity; if audit records still refer to the identity, it stays with no access and the page says so. No action can remove your own access or the last enabled owner.

**Client access** lists every named client project grant with active, expired or revoked state and expiry date. **Give client access** grants a client account to a project whose client viewer is published (creating a verified client account without sending email) and **Revoke** withdraws it. **Client links** lists older shared links with their state, expiry and next step; **Preview what they see** opens the same client-designated fields the live page shows — for both legacy links and named client views — and lets the owner revoke the link. Nothing internal (notes, costs, supplier data, closed decisions) enters a preview.

**Security and anomalies** shows every member's last sign-in time, active session count, passkey count, failed access attempts and recent account activity. Failed sign-in codes, authenticator codes, throttled attempts and sign-in attempts by non-members, parked accounts and client accounts are recorded as a 40-character SHA-256 email bucket and network bucket only, never as raw addresses, codes, cookies or user agents (`studio_access_failures`, written through the service-role-only `studio_access_failure_record`). The anomaly list flags 5 or more failed attempts for one email inside 10 minutes, any attempt on a parked account, 3 or more attempts for an unknown email, a refused revoked session, a security setting changed by another account, a session from a new country and 3 or more sign-outs in 24 hours. If any source fails to load, the page says so instead of showing an all-clear.

Apply [20261230160000_account_management.sql](supabase/migrations/20261230160000_account_management.sql). It adds the park columns on `studio_members`, the `studio_access_failures` table and service-only recorder, the staff-safe `studio_account_directory` function, and owner-only `studio_owner_account_list`, `studio_owner_security_events`, `studio_owner_access_failures`, `studio_owner_client_access`, `studio_owner_client_projects`, `studio_owner_park_member`, `studio_owner_unpark_member`, `studio_owner_remove_member` and `studio_owner_queue_account_email` functions. It also extends the security event kinds with account lifecycle events and keeps the existing `/integrations/access` review page working.

## Agent model and handoffs

Every agent task uses one shared model path. Holly Daze’s project review, Ella Vator’s brief checks, Justin Thyme’s finance notes and every other role call the same `generateText` function, so a model change applies to the whole Desk. The default provider is **DeepSeek** and the default model is **DeepSeek 4.1 Flash** (`deepseek-flash`). If `STUDIO_AI_API_KEY` is set without `STUDIO_AI_PROVIDER`, the Desk selects DeepSeek. Set the following in Vercel Production:

```sh
STUDIO_AI_PROVIDER=deepseek
STUDIO_AI_API_KEY=…
STUDIO_AI_MODEL=deepseek-flash
```

`DEEPSEEK_API_KEY` is also accepted when `STUDIO_AI_API_KEY` is empty. An explicit provider or model still wins, so a deliberate alternative configuration is not overwritten. The Integrations page shows the model that every agent will use. DeepSeek drafting runs with thinking disabled so the bounded JSON review completes within the task budget. `STUDIO_AI_BASE_URL` is only needed for a custom gateway.

Agents can pass work and data to each other from a task review. Each handoff has a sender, recipient, subject, message, a small JSON data object and optional exception reason. Sending one creates a queued task for the receiving agent, copies the message and source result into its brief and continues the same chain. A chain can make up to eight hops. A task has at most one open outgoing handoff.

**Robin Banks is the enforced default route.** The sender is the current task’s agent and cannot be chosen by the browser. A handoff to Robin Banks needs no reason. A handoff from Robin Banks to any agent needs no reason. A direct handoff between two other agents needs a recorded exception reason of 8 to 400 characters. The database check, the server action and the model prompt apply the same rule. The model may include an optional handoff recommendation in its JSON draft; the worker queues it only after the draft is saved and the model rule passes. Justin Thyme’s finance work never auto-routes, and a finance handoff is marked owner-only so staff cannot read the chain.

The **Handoffs** page shows the last 100 messages grouped by chain, with the route, status, exception reason, shared data and links to the source and receiving tasks. Each task also shows its own chain and a handoff form. Deleting a finished task also removes the handoff rows that reference it, so their message and data do not remain behind. Apply [20261213000000_agent_handoffs.sql](supabase/migrations/20261213000000_agent_handoffs.sql). It adds the handoff table and policies, the owner-only task flag, the chain and worker functions, and the task-status trigger. No additional environment variable is required beyond the DeepSeek settings above.

The Handoffs page shows each chain as a route card: named steps, who holds the work now, the next step, a blocked state when the receiving task is gone, what the latest hop carries, and an owner-only badge for finance or owner-only chains. The summary figures filter the chains (Messages, Open, Through Robin Banks, Direct exceptions). Opening a hop uses an accessible dialog driven by `?hop=<id>`, so refresh, Back and shared links reopen the same hop without losing list position. The dialog shows the routing rule and recorded exception reason, the full message, shared data as short facts with the full JSON and a copy action one disclosure away, and previews of the linked tasks with links to Today. The page refreshes itself every 60 seconds and when the tab becomes visible.

The handoff form on a task validates the exception reason inline (8 to 400 characters, with a counter) and the JSON data before sending, keeps typed input after a server error, and explains when sending is blocked: a running draft, an open outgoing handoff, the eight-hop chain limit, or finance work for staff. The task panel shows the chain status, route and next step, links to the full chain, and never offers sending while a hop is open. No new handoff migration is required beyond `20261213000000_agent_handoffs.sql`.

## Client conversations

The owner-only **Customers** page finds a customer by name or email and shows one thread of inbound replies and studio emails, next to their enquiries, projects, questions, follow-ups and leads. Staff can write a reply from the thread. The reply becomes a review task and one approved queue row, with the inbound Message-ID as its parent; the normal worker sends it. The RPC `studio_queue_customer_reply` keeps the insert atomic and owner-only. Migration `20261212220000_customer_reply.sql` adds it.

## Client project page

Each project can create a public client link. The linked page shows the current stage, photo updates, decisions waiting for approval, quote and payment status, and a signoff button. The link is a capability URL: treat it like a password and revoke it when work ends. The owner project page creates, copies and revokes the link, and records photo updates, decisions and payments. Migration `20261212230000_client_portal.sql` adds the tables and RPCs.

The owner can preview the client link before sharing it: the preview is built only from client-designated fields (visible updates, client-visible open decisions, stage, progress, next step, payment and sign-off). Hidden updates and decisions, internal notes, costs, supplier data, drawing issues and closed decisions never appear. Creating a new link replaces the old URL, revoking stops it immediately, and the full link is shown only once after creation.

## Owner alerts

A task failure, a failed worker run, a mail item that needs attention, or a model usage limit is an owner alert. These alerts do not send email. The owner sees them in the alert bar at the top of the workspace, can read the full list, and can clear one alert or all of them. The Desk keeps the cleared time and owner as the audit record. Apply [20261213140000_owner_alert_bar.sql](supabase/migrations/20261213140000_owner_alert_bar.sql). It adds the in-app status, the alert list and clear functions, and stops the email claim from taking an alert. A review, digest, new enquiry, website preview or weekly brief still sends its normal owner email.

## Email delivery events and suppression

A `sent` queue row only means Resend accepted the message. Set `RESEND_EVENTS_WEBHOOK_SECRET` (the Svix signing secret) and register `https://<desk-domain>/api/mail/events` in Resend. Signed `email.delivered`, `email.delivery_delayed`, `email.bounced` and `email.complained` events update `studio_outbox.delivery_status` and are shown on the task, quote and Integrations rows and in the mail API. A bounce or complaint adds the address to `studio_email_suppressions`; later sends to that address are held in `attention` before any provider request. Owners can review and remove a suppression in **Integrations**. Migration `20261212210000_mail_delivery.sql` adds the columns and list. The endpoint returns 503 until the secret is set.

## Procurement and delivery scheduling

**Procurement** collects products from links and turns them into a delivery schedule. The Desk fetches the page metadata for the image, title, supplier, price and lead time. Staff add the room, quantity, finish or sample, needed-on-site date and an optional linked decision. The schedule tracks proposed, sample ordered, approved, declined, ordered, delivered and installed.

Staff record the order reference, the date the purchase commitment was confirmed and the expected arrival. They can mark a sample ordered, a delivery received and an installation complete. The page flags an item when its needed-on-site date has passed or when the expected arrival is after that date. It also flags an ordered item until the supplier confirms delivery. The buying view groups active items by supplier and shows each line total and the supplier total. The summary counts open items, late items, unconfirmed deliveries and committed value.

A public share link lets the client approve or decline a proposed item or a sample. The link shows the quantity and finish. It does not show the needed, expected, commitment or delivery dates, the linked decision or the void history. Owners manage share links and can void a mistaken row with a reason. Voiding keeps the record, removes it from the active board, buying view and share link, and is enforced by an owner-only database function. Staff can edit the schedule and order steps but cannot change the void columns.

Client and studio procurement decisions now identify the revision and preserve the details that were shown. Changing a price, quantity, finish or other shared term requires a fresh decision; changing internal schedule dates does not. Previous receipts stay with the item and the schedule shows the latest five. Earlier approvals without a saved revision must be confirmed again before a new order. Once an order is recorded, amend the schedule dates or ask the owner to void and replace the item; do not rewrite the agreed terms.

Apply [20261217040100_client_decision_evidence.sql](supabase/migrations/20261217040100_client_decision_evidence.sql) before deploying the matching web code. Forms left open from older versions must refresh before approving or signing off. Client sign-off now requires a confirmed count of zero open snags and records the London completion date for new sign-offs. It does not guess dates for older rows.

Apply [20261212900000_procurement.sql](supabase/migrations/20261212900000_procurement.sql) after the finance migration. It adds the schedule fields, statuses, constraints, decision link, owner-only void function and updated share functions. Migration `20261212240000_sourcing.sql` adds the original tables and share RPCs. A link that cannot be fetched can still be saved with the details entered by hand.

`/sourcing` groups the schedule by project and room and shows a buying view grouped by supplier. The four totals (open items, late, delivery not confirmed, committed value) name what they count and filter both views when clicked. Each item card carries one plain next step and the primary button for it: add missing details, review and approve or mark a sample ordered, record the order reference and commitment date, record a supplier delivery date, mark delivered, mark installed, or open the linked client decision. Missing supplier, price, needed date and finish are labelled. An item linked to a client decision can be ordered, delivered or installed only after that decision is approved; the database trigger `studio_sourcing_decision_guard` enforces this and the page explains the block. Owners manage the share link in an owner-only dialog with a preview of what the client sees, a replace or revoke confirmation, and a one-time copyable link. Item details, editing, ordering, stage changes and voiding open in accessible, URL-backed dialogs (`?item=<id>&panel=…`), so closing keeps the filter and scroll position. A product page that cannot be read still saves details typed by hand. The page refreshes every 60 seconds and when the tab becomes visible, and item changes also revalidate the project page.

Apply [20261212900000_procurement.sql](supabase/migrations/20261212900000_procurement.sql) after the finance migration, then [20261229120000_sourcing_order_decision_guard.sql](supabase/migrations/20261229120000_sourcing_order_decision_guard.sql). The last migration adds the linked-decision order guard.

## Booking and calendar

The public `/book` page offers a consultation or site visit. It reads Google Calendar free/busy for the configured studio calendar and refuses a slot that overlaps. Staff see requests at `/bookings` and can confirm or cancel them. A confirmation writes a Google Calendar event; a cancellation removes it. The request is kept when the calendar is not connected, and the page says the event was not created. The write path needs the `calendar.events.owned` scope. Without it, requests still arrive but no event is written. Confirming or cancelling also queues one client email through the approved email queue. If email is not configured, the booking still changes and the page says the email was not queued. The confirmation email carries a signed client link to `/booking/<token>`. Set `STUDIO_DESK_URL` to the public Desk origin so that link points at the public site; without it the action uses the request origin. The client can cancel, or request another offered time. Every read and write uses a token-scoped security-definer function. A double cancel is idempotent and sends no second email. The calendar removal result and the email result are shown separately. Staff see the requested reschedule time and can accept or decline it in one action at `/bookings`. Accepting moves the booking through an owner-only function, re-checks the offered time and slot conflict, queues one approved update email and moves or creates the calendar event; a stale event id is replaced. Declining keeps the original time and calendar event, queues a clear client email and lets the client ask again. A double decision is refused and sends no second email. The calendar move and email results are shown separately. Staff also see a calendar sync state for each booking, with the last failure reason and attempt time. The **Calendar sync** panel counts the bookings that need sync. **Repair calendar event** fixes one booking. **Sync all that need it** repairs every eligible booking. A confirmed booking gets an event and a cancelled booking keeps no event. A stale or missing event id is replaced. The repair uses the same Google helper and the single calendar recorder as the rest of the diary. It never queues client mail, because it does not change the booking. A double click is refused or reuses the same stable event id. The page reports the real outcome, such as **2 synced, 1 still not connected**. Every confirmed booking also shows **Add to calendar**: a `.ics` download and prefilled Google Calendar and Outlook links. The file is built from the booking record, not from a Google write, so it still works when the calendar is not connected or the last sync failed. It uses a stable booking UID, UTC start and end times, escaped and folded text, and a one-hour default when no end is stored. Pending and cancelled bookings show why there is no live event to add. The download route refuses unknown, pending, cancelled and non-member requests, and the database read function returns only safe booking fields, never client email, phone, notes or payment data. This read is available to MFA-verified owners and staff because it is read-only; owner-only booking writes are unchanged. No new environment variable is needed. Migrations `20261212250000_booking.sql`, `20261212260000_booking_mail.sql`, `20261212270000_booking_self_service.sql`, `20261212280000_booking_reschedule_decision.sql`, `20261212290000_booking_calendar_sync_repair.sql` and `20261212300000_booking_calendar_export.sql` add the booking table, slot guard, email queue function, client token link, cancel and reschedule functions, owner decisions, calendar move outcomes, sync repair, recovery paths and the credential-free calendar export.

The `/bookings` page groups the diary as **Requests to confirm**, **Reschedules waiting for a decision**, **Calendar sync needs attention**, then **Upcoming confirmed visits** (plus cancelled and past visits). Each card shows the next step, who it waits on, and separate **Calendar** and **Email** outcome boxes with any failure reason and last attempt. Owner actions (confirm, cancel, accept or decline a reschedule, repair calendar sync) open accessible, URL-backed dialogs (`?booking=<id>&panel=…`). The confirm, cancel and reschedule dialogs show the exact client email (recipient, subject and body with the secure manage link) and require the owner to tick the exact-message approval box before the email is queued. With email not configured the booking still changes and the page says the email was not queued; a calendar repair never sends a client email. The calendar sync panel explains what needs fixing and what a repair will do, and add-to-calendar links (.ics, Google, Outlook) are offered only when genuinely available. Staff can read the diary and open details and task links, but cannot confirm, cancel, decide a reschedule or repair the calendar.

## Outbound booking webhooks

An MFA-verified owner opens **Integrations → Outbound webhooks** to register an absolute HTTPS receiver and choose any of these events: `booking.confirmed`, `booking.cancelled`, `booking.rescheduled`, `booking.reschedule_requested`, `booking.reschedule_declined` or `integration.event` (events posted through the API). **Edit endpoint and event subscriptions** changes the label, URL or event choices later; the choices are stored on the endpoint and apply to the next booking change. Only matching events create a delivery. The signing secret appears once after creation and once after rotation; copy it then. Rotation replaces it for new deliveries. **Pause** stops new sends and skips queued deliveries; **Resume** allows new sends. **Delete** is a soft delete: the endpoint disappears from the list but its past attempts remain under **Recent delivery attempts**. In development only, a loopback or private-host HTTP receiver is accepted for local testing. Production requires a public HTTPS URL.

The booking mutation writes the endpoint deliveries in the same transaction through a trigger, so a receiver cannot delay the staff or client action. The existing `/api/cron` worker claims one due delivery at a time and sends the request. A non-2xx response, a network error and a timeout are all retried with the documented waits of 10, 30 and 90 seconds, for four automatic attempts in total. A receiver that does not answer within 10 seconds is retried. The attempt table keeps every attempt number, status, HTTP response code and timestamp. A duplicate worker claim sends nothing. After the fourth failed attempt the delivery is parked as `failed` with the last HTTP status and error text.

A failed delivery in the log has **Retry once** for the MFA owner. It queues one more attempt on the same delivery with the same event id, body, signed timestamp and signature, so the receiver can de-duplicate on the event id. The attempt number continues and `attempt_limit` grows by one. Each click adds one attempt, up to a hard ceiling of eight attempts in total. The worker sends the queued attempt on its next run. A delivery that is not failed is refused.

Each endpoint shows its recent delivery history: event, status, attempt count of the current budget, last response code, last error and timestamps. A failed delivery also has **Replay as new delivery** for the MFA owner. Replay queues one new delivery with the same event id, signed body and signed timestamp but a new delivery id and a fresh four-attempt budget; `replay_of` links it to the original. The original row and its attempts stay unchanged. A delivery can be replayed once, and a replay of a delivered row is refused. Replay and retry are owner-scoped: another owner cannot list, retry or replay the delivery.

An inbound event uses a different envelope: `data` carries the sender `type` and the raw `payload` object instead of `booking` and `reschedule`. The event id is the same id stored on the Desk and shown in **Received events**. Route receivers on `data.type`.

The versioned payload uses `version: "2026-12-12"`. It identifies the booking by id and carries only these safe fields: `status`, `service`, `starts_at`, `ends_at`, `timezone`, `location`, `join_details`, `staff_name`, `calendar_event_id`, `cancelled_via` and `updated_at`. Reschedule events add `reschedule` with `status`, `requested_starts_at`, `previous_starts_at` and `request_id`; other events use `null`. Client name, email, phone, notes and payment data are never included.

```json
{
  "version": "2026-12-12",
  "id": "event-uuid",
  "event": "booking.confirmed",
  "occurred_at": "2026-12-12T10:00:00.000Z",
  "booking": {
    "id": "booking-uuid",
    "status": "confirmed",
    "service": "Consultation",
    "starts_at": "2026-12-18T14:00:00.000Z",
    "ends_at": "2026-12-18T15:00:00.000Z",
    "timezone": "Europe/London",
    "location": "Own. Interior Design",
    "join_details": null,
    "staff_name": null,
    "calendar_event_id": null,
    "cancelled_via": null,
    "updated_at": "2026-12-12T09:59:00.000Z"
  },
  "reschedule": null
}
```

Each request has these headers:

| Header | Value |
| --- | --- |
| `x-studio-event` | The event name. |
| `x-studio-delivery` | Stable delivery UUID. Use it to de-duplicate retries. |
| `x-studio-timestamp` | Unix time in seconds fixed when the delivery was created. A retry reuses it. |
| `x-studio-signature-v2` | `sha256=<lowercase hex HMAC-SHA256>` over the version, timestamp, event name, delivery id and raw body. Use this header. |
| `x-studio-signature` | The legacy signature over the timestamp, a dot and the raw body. It stays for older receivers. |
| `x-studio-webhook-version` | `2026-12-12` |

The v2 signature is `HMAC-SHA256(secret, "v2" + "\n" + timestamp + "\n" + eventName + "\n" + deliveryId + "\n" + rawBody)`. It binds the raw body to the timestamp and the two identifier headers, so a changed header, body or timestamp fails. The legacy header is `HMAC-SHA256(secret, timestamp + "." + rawBody)`. Verify the v2 header before parsing or trusting the JSON. The signed timestamp is the delivery creation time; a retry reuses it, so a receiver that enforces a five-minute window compares against the creation time, not the retry time.

The worker reads the endpoint secret when each attempt starts. Rotation therefore changes the signature on the next attempt, including a retry of a delivery queued before the rotation. Update the receiver before you rotate; the old secret stops working at that point. The secret is shown once at endpoint creation and once at rotation, and no list, read API, activity row, delivery JSON or page shows it again. Store the event id from the body, or the delivery id, and ignore a repeated request.

Each endpoint also has **Send test**. It creates one real `webhook.test` delivery now, uses the same headers and signatures, and records the result at once. A test is never retried automatically, so its delivery stops after one attempt. If it fails, **Retry once** can queue one more attempt with the same signed body. The result, HTTP status and time appear in the delivery history and the attempt audit list. This proves the receiver and the secret without waiting for a booking event.

No new environment variable is required. Each endpoint stores its own absolute receiver URL, so webhook delivery does not use `STUDIO_DESK_URL`. Migration `20261212310000_booking_webhooks.sql` adds the endpoint, delivery and attempt tables, the retry worker functions and the owner-only security-definer functions. Migration `20261212370000_webhook_delivery_replay.sql` adds replay links, owner-scoped delivery history and replay, the `webhooks:read` scope and the service-role delivery reads. Migration `20261212380000_webhook_test_fire.sql` allows the `webhook.test` event and adds the owner-only test start and record functions. Migration `20261212390000_webhook_retry.sql` adds the fixed signed timestamp, the per-delivery attempt budget and the owner-only manual retry function, and lets every attempt number continue past the automatic cap. The admin page reports when a migration is missing or no endpoint exists.

## Booking API and access tokens

An MFA-verified owner opens **Integrations → Booking API** to create a named token and choose any of `bookings:read`, `bookings:reconcile`, `webhooks:read`, `bookings:create`, `bookings:cancel`, `bookings:reschedule`, `services:read`, `availability:read`, `events:write`, `events:read` and `deliveries:redeliver`. The plaintext token (`studio_` followed by 64 hex characters) appears once after creation; copy it then. The Desk stores only its SHA-256 hash, the selected scopes, the hint, the last-used time and an expiry 90 days after creation. **Revoke token** takes effect immediately. The audit list keeps past requests after revocation. Each token belongs to the owner who created it, so another owner cannot list or revoke it. Signed-out users, non-owners and the anonymous SQL role are refused by the security-definer functions.

The versioned API uses the JSON error and no-store style of the existing routes. Send `Authorization: Bearer studio_…` and `Content-Type: application/json` for a create:

| Route | Scope | Result |
| --- | --- | --- |
| `GET /api/v1/health` | Any valid token | Confirms the token is live and returns its name, scopes and the server time. |
| `GET /api/v1/bookings` | `bookings:read` | Up to 100 upcoming pending and confirmed bookings, earliest first. |
| `GET /api/v1/bookings/{id}` | `bookings:read` | One booking. |
| `GET /api/v1/reconcile/bookings` | `bookings:reconcile` | Paginated booking list with a stable cursor, start-time window, status and `updated_since` filters. |
| `GET /api/v1/reconcile/bookings/{id}` | `bookings:reconcile` | One current booking for reconciliation. |
| `GET /api/v1/webhooks/deliveries` | `webhooks:read` | Recent webhook deliveries for the token owner, with optional `limit`, `endpoint` and `status`. |
| `GET /api/v1/webhooks/deliveries/{id}` | `webhooks:read` | One webhook delivery for the token owner. |
| `POST /api/v1/bookings` | `bookings:create` | Creates a confirmed booking. |
| `POST /api/v1/bookings/{id}/cancel` | `bookings:cancel` | Cancels a pending or confirmed booking. |
| `POST /api/v1/bookings/{id}/reschedule` | `bookings:reschedule` | Requests a different offered time for a pending or confirmed booking. |
| `GET /api/v1/services` | `services:read` | Lists the bookable consultation and site-visit services. |
| `GET /api/v1/availability?service=&from=&to=` | `availability:read` | Lists open slots for one service and a London date range of up to 31 days. |
| `POST /api/v1/events` | `events:write` | Stores a typed JSON event and fans it out to subscribed webhooks. |
| `GET /api/v1/events` | `events:read` | Pages received events newest first with type, time and cursor filters. |
| `GET /api/v1/events/{id}` | `events:read` | Reads one event with each webhook delivery outcome and attempt history. |
| `POST /api/v1/events/{id}/deliveries/{deliveryId}/redeliver` | `deliveries:redeliver` | Queues one more attempt for one delivery, keeping the body and signature. |

An event body has `type` and `payload`. `type` is a lowercase slug of letters, digits, dots, dashes or underscores, up to 80 characters; `payload` is a JSON object of up to 14,000 characters. The Desk stores the event with the type, payload, source token and received time, then queues one delivery for every active endpoint owned by the same owner and subscribed to `integration.event`. The response is `202` with `data.id`, `data.type`, `data.received_at` and `data.deliveries` (the queued count). The owner sees the event and its delivery summary under **Received events**. A malformed body returns `400 invalid_json` or `400 invalid_input` with `field`. Send an optional `Idempotency-Key` header to make a retry exactly-once: the same key with the same body returns the original `202` body with the same event id and `idempotency-replayed: true`, and creates no event or delivery; the same key with a different body returns `409 idempotency_conflict` with `field: "idempotency-key"` and writes nothing.

Scope `events:read` reads the events back. `GET /api/v1/events` pages newest first: `limit` is 1–50 and defaults to 20, `type` is the exact sender type, `since` and `until` are inclusive ISO 8601 timestamps, and `cursor` is the opaque `pagination.next_cursor` from the previous page. Keep the same filters for the walk and continue until `next_cursor` is `null`; `pagination.has_more` says whether another page remains. `GET /api/v1/events/{id}` returns the event plus one row per delivery with the endpoint id and label, status, attempts, last HTTP status, last error, timestamps and the full attempt history. An unknown or foreign id returns `404 not_found`. An invalid `limit`, `cursor`, `type`, `since` or `until` returns `400 invalid_input` with that `field`. Responses never include the source token, its hint or another owner's rows.

Scope `deliveries:redeliver` queues one more attempt for exactly one delivery: `POST /api/v1/events/{eventId}/deliveries/{deliveryId}/redeliver`. The delivery keeps its event id, raw body and signed timestamp, so the receiver sees the same event and signature. The response is `202` with the delivery id, event id, status `queued`, attempts, attempt_limit and next_attempt_at. A mismatched pair returns `400 invalid_input` with `field: "delivery"`; an unknown or foreign id returns `404 not_found`; a delivery with all eight attempts used returns `409 attempt_limit`, and an inactive endpoint returns `409 delivery_inactive`.

The health route needs no scope beyond a live token, so a tool can check its credentials before it calls a data route. It updates last-used and is recorded in the activity list like every other call. A missing, unknown, revoked or expired token returns `401 missing_token` or `invalid_token` as JSON.

A token reads only bookings owned by its owner. A create from the API records that owner on the new booking. Public and service-created bookings belong to the first enabled studio owner. Another owner's token cannot list, read, cancel or reschedule them. This keeps owner data separate while the staff pages keep their studio-wide view through the service role.

The reconciliation list fixes a database snapshot on the first page. Ordering is oldest `updated_at` first, then id, so a full walk is deterministic. Pass the returned `pagination.next_cursor` as `cursor`; keep the same filters and continue until `next_cursor` is `null`. A row changed after the snapshot does not move into a later page, so the walk does not repeat or skip a row. `limit` is 1 to 50 and defaults to 25. `from` and `to` are inclusive ISO 8601 UTC timestamps for `starts_at`; `status` accepts `pending`, `confirmed` or `cancelled`; `updated_since` is an inclusive ISO 8601 UTC timestamp for the last real booking change. An invalid cursor or filter returns `400 invalid_input` with `field`. A single read for another owner returns `404 not_found`. Both routes record activity and return the same rate-limit headers as every other versioned call.

The webhook delivery read identifies each row by its stable delivery id and originating `event_id`. It reports `event`, `endpoint_id`, `endpoint_label`, `status`, `attempts`, `last_response_code`, `last_error`, `created_at`, `updated_at`, `delivered_at`, `replay_of`, `replayed_at` and `replay_id`. It never returns the receiver URL, signing secret, raw request body or owner columns. `limit` is 1 to 50 and defaults to 25; `status` accepts `queued`, `sending`, `delivered`, `failed` or `skipped`; `endpoint` is an optional endpoint UUID. A delivery from another owner returns `404 not_found`. Use the event id inside the signed payload to de-duplicate an intentional replay.

A create body has `name` and `email`, optional `phone` and `notes`, `kind` (`consultation` or `site_visit`) and `starts_at`. The time must be an offered weekday 10:00 or 14:00 London slot in the next 14 days. The API reuses the staff confirmation and cancellation path, so the calendar step and the `booking.confirmed` or `booking.cancelled` webhook delivery run exactly as they do from `/bookings`. It deliberately does not queue a client email. The create and cancel responses include `calendar` and `mail: "not_queued"`; the reschedule response includes `reschedule` and `mail: "not_queued"`.

A reschedule body has `starts_at` for the new offered time. The route supplies a server-side manage token and calls the same token-scoped RPC as the client self-service link, so the notice window, offered-slot rule and pending-request rule are identical. The booking does not move until the studio accepts the request. A successful response returns the safe booking fields plus `reschedule.status: "requested"` and `reschedule.requested_starts_at`. It emits `booking.reschedule_requested` through the existing trigger and does not queue a client email. The cancel route calls the same helper as the staff action, emits `booking.cancelled` and also does not queue a client email.

Create, reschedule, cancel and inbound event accept an optional `Idempotency-Key` header. A retry with the same key, route and effective JSON body replays the original status and exact body with `idempotency-replayed: true`. The handler does not run again, so no second booking, reschedule, cancellation, event, delivery or webhook event is created. An inbound event replay returns the same event id and `deliveries` count. Keys belong to the token owner and expire after 24 hours, so another owner can never dedupe, observe or complete the record; an unknown or expired key runs normally. The same key with a changed body or route returns `409 idempotency_conflict` with `field: "idempotency-key"` and without echoing the first payload. A key still in progress returns `409 idempotency_in_progress`. Keys must be 1 to 255 visible characters. Use a new key for a new request.

Every versioned response carries `x-ratelimit-limit`, `x-ratelimit-remaining` and `x-ratelimit-reset`. The reset value is seconds until the same one-minute window frees a slot. Authenticated requests also carry `x-ip-ratelimit-limit`, `x-ip-ratelimit-remaining` and `x-ip-ratelimit-reset`, because both the token and address windows are enforced. A refused response reports zero remaining for the refusing window and a truthful `retry-after`.

The availability route reuses the same diary and Google Calendar check as the public `/book` page. `service` is `consultation` or `site_visit`; `from` and `to` are `YYYY-MM-DD` London dates. The response reports `calendar` as `checked`, `not_configured` or `not_checked`, and returns `503 calendar_unavailable` rather than offering a slot when the calendar cannot be read. It returns only slot times, labels and public service facts. A missing or invalid query returns `400 invalid_input` with the failing field.

The response `data` object carries only the calendar-safe fields: `id`, `status`, `service`, `starts_at`, `ends_at`, `timezone`, `location`, `join_details`, `staff_name`, `calendar_event_id`, `cancelled_via` and `updated_at`. Client email, phone, notes and payment data are never returned.

Errors are structured JSON with `version`, `error.code`, `error.message` and, for input errors, `error.field`: `400 invalid_json`, `invalid_input` or `invalid_idempotency_key`, `401 missing_token` or `invalid_token` (unknown, revoked or expired), `403 insufficient_scope`, `404 not_found`, `409 slot_taken`, `already_cancelled`, `reschedule_exists`, `same_slot`, `cancelled`, `idempotency_conflict` (with `field: "idempotency-key"`) or `idempotency_in_progress`, `413 body_too_large`, `429 rate_limited`, `503 calendar_unavailable` and `500`/`503` server or database errors. A reschedule body outside the offered slots returns `400 invalid_slot` with `error.field: "starts_at"`. Limits are 120 requests per minute per token and 30 per minute per address for missing or invalid tokens. The address window is also checked before an authenticated token is resolved. The `x-ratelimit` headers show the token window for authenticated calls and the address window for missing or invalid tokens; `x-ip-ratelimit` always shows the address window. Every request is recorded with its token, route, method, status and time, including idempotent replays; the owner sees the newest 20 under **Recent API activity**.

The API reuses the existing `STUDIO_DESK_URL` value for copyable examples. No new environment variable is required. If it is absent, the routes still work on the current host and the admin page reports that the public base URL is not configured. Migration `20261212320000_booking_api_tokens.sql` adds the token and activity tables and the owner-only security-definer functions. Migration `20261212330000_booking_api_discovery.sql` widens the token scope constraint for the two discovery scopes. Migration `20261212340000_booking_api_reschedule.sql` adds the reschedule scope. Migration `20261212350000_booking_api_idempotency.sql` adds the idempotency records and the observable rate-window function; `20261212700000_owner_idempotency.sql` moves those records to the token owner so a retry from another key of the same owner replays, while another owner stays separate. Migration `20261212360000_booking_api_reconcile.sql` adds booking ownership, a real `updated_at`, the `bookings:reconcile` scope and the owner-scoped snapshot page functions. Migration `20261212370000_webhook_delivery_replay.sql` adds webhook replay links, owner-scoped delivery history and replay, the `webhooks:read` scope and the token-owner delivery reads. Migration `20261212400000_inbound_events.sql` adds the `events:write` scope, the inbound event table, the owner-scoped event list and the accepted-event fan-out to `integration.event` subscribers. Migration `20261212500000_event_read_api.sql` adds the `events:read` scope and the owner-scoped event page and detail functions with per-delivery outcomes. Migration `20261212600000_delivery_redeliver.sql` adds the `deliveries:redeliver` scope, the owner-scoped redelivery functions and the per-delivery attempt history in the event reads. The admin page documents the routes, scopes, retry and pagination rules, rate headers, the six webhook events and the inbound event body, and reports when a migration is missing, no token exists or the base URL is absent.

## own.site website improvements

The owner-only **own.site** page runs public GET checks against the Own. homepage, `robots.txt` and `sitemap.xml`. It checks browser security headers, title, description, canonical URL, viewport, language and missing image alt attributes. The scheduler requests a check daily at 08:00 UTC when `CRON_SECRET` is configured. The page also has a manual check and shows the last successful scan. Held suggestions remain orange and dismissed suggestions stay hidden when the same check recurs.

**Implement now** creates a work item for Kent C Strait. For the two supported header edits, the Desk can also create an `own-site/` branch and a draft pull request when the website connection is verified and the Next.js config matches the expected structure. For other changes, link the implementation's pull request from own.site once it has been prepared. Website previews should use Vercel's Preview environment with test services, test data and restricted access.

### Connect the website

1. Register a GitHub App and install it on the website repository only. Use **Contents read/write**, **Pull requests read/write** and the default metadata permission. In Vercel Connect, create a custom OAuth connector using that GitHub App's client ID and secret. Add the callback URL supplied by Vercel Connect to the GitHub App's user authorisation settings. Link the connector to the Desk project's Production environment.
2. In own.site, enter the verified website repository, Vercel Production branch, website Vercel project and team IDs, and the connector UID (`oauth/…`). Supply a Vercel token that can read the website project, domain and deployments. Store it as Sensitive. The Desk verifies that the Vercel project owns `www.own-id.co.uk` and is Git-linked to that repository and branch. Use the account that can write to the website repository when selecting **Sign in with GitHub**.
3. Allow Preview deploys for website branches beginning `own-site/`. Keep the live Vercel project linked to its verified Production branch. Use GitHub's pull request checks and protection for that branch, including dismissing prior approvals on a new push where available.
4. In the Desk, wait for **Preview ready** or select **Check preview status**. The Desk checks the Vercel project, branch and commit before linking the preview. A new ready commit queues an owner notification through the Desk's configured email and push delivery. Test that preview, approve the displayed commit, then review and merge the pull request in GitHub. The website's Vercel Git integration handles the release from the Production branch.

The initial scan is a limited review of public responses. Use the repository's normal validation for application behaviour, dependencies and changes to the client portal.

## Manage Studio Desk migrations

### Isolated staging

Use the `Studio-Desk-Staging` Supabase project in London with the `studio-desk-staging` Vercel project. Keep the staging `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SECRET_KEY` in that Vercel project. Mark keys Sensitive and scope them to the staging project's deployment environments. The Vercel project's build root is `web` with Node 24. To deploy a snapshot with the CLI, link the repository checkout to the staging project and run `vercel deploy --prod --local-config web/vercel.staging.json` from the repository root. The `--prod` target here belongs to the isolated staging project.

The staging configuration omits scheduled jobs and is suitable for testing with synthetic data. With migrations verified, use server-only `STUDIO_ROBIN_HOME_ENABLED=true` and `STUDIO_PROJECT_CONTEXT_ENABLED=true` in the isolated pilot, not Production. Either can be disabled independently. Direct pushes to `web` run the app and browser checks without a live account. To require the separate signed-in check, run **Studio Desk browser checks** with **Require the authenticated check** enabled; the protected `studio-desk-staging` GitHub environment must supply the isolated origin and a disposable staging owner session. A skipped signed-in check is not release evidence. Set a staging-only `CRON_SECRET` in Vercel when testing a worker invocation. Use test accounts and integration credentials for any staging tests that need email or model calls. Keep the live website enquiry bridge and client data out of staging. Disable public sign-up and configure the email OTP template and a named test user before testing staff sign-in.

Run the pinned CLI from `web/`. It writes new numbered files into `supabase/migrations/`. The source website bridge in `integrations/` has its own database and stays outside this migration stream.

```sh
npx --yes supabase@3.5.0 migration new describe_change
npm run db:check
npx --yes supabase@3.5.0 start
npx --yes supabase@3.5.0 db reset
```

The reset command rebuilds the local Supabase database and applies every numbered migration. Use it only with disposable local data. CI applies the migrations from scratch in PGlite and runs the row-policy and worker tests. Apply every numbered migration in [supabase/migrations](supabase/migrations) in numeric order, ending with [20261229100000_expense_receipt_link.sql](supabase/migrations/20261229100000_expense_receipt_link.sql), [20261229110000_member_tour.sql](supabase/migrations/20261229110000_member_tour.sql) and [20261229120000_sourcing_order_decision_guard.sql](supabase/migrations/20261229120000_sourcing_order_decision_guard.sql). The receipt migration lets an owner or the submitting member add or fix an HTTPS receipt link on their own non-voided expense; the sourcing guard blocks moving a sourcing item to ordered, delivered or installed while its linked client decision is not approved.

For hosted changes, link the CLI to the **dedicated Studio Desk project**, inspect the pending migrations and apply in order:

```sh
npx --yes supabase@3.5.0 link --project-ref "$STUDIO_DESK_PROJECT_REF"
npx --yes supabase@3.5.0 db push --remote --dry-run
npx --yes supabase@3.5.0 db push --remote
```

If an older Desk database already has SQL applied manually, reconcile its recorded migration history with the actual schema before its first push. Check that each earlier migration is represented in the database before marking its version applied. Apply migrations before deploying any web build that depends on them.

## Connect the Own. website enquiry database

Apply [integrations/source-bridge.sql](integrations/source-bridge.sql) in the **source** Own. Supabase project. The private view reads the live `public.enquiries` fields for reference, name, email, phone, enquiry type, brief, status and received time. It matches the submitted email against `public.profiles` to show the company and account status when there is one match. An enquiry without a unique match still appears. This setup preserves the website's existing enquiry and profile records as the source of truth.

The bridge grants column-level reads to a dedicated no-login view owner and grants the Desk reader access only to the view. The source tables keep their existing RLS and gain policies scoped to that view owner. Keep the bridge schema outside the source project's exposed Data API schemas.

Create a unique password for `own_studio_enquiry_reader` using the database administration channel and enable LOGIN. Pass a TLS PostgreSQL connection URL for **that role** as `OWN_SOURCE_DATABASE_URL`. When using the Supabase pooler, use the project's pooler host and port, with the pooler username for that role. Add the project CA certificate via `OWN_SOURCE_CA_CERT` if required for hostname verification.

The Enquiries page lists the latest 50 submissions. Contact details, the brief and any matching account details are available when staff open an enquiry. Starting a task from an enquiry prefills the reference and service lane and selects Client & Briefs. Staff enter the context the agent needs. Customer account status is informational and staff sign-in uses the separate Desk membership.

`/enquiries` shows each submission with a short brief summary, pipeline state, one plain next step and chips for what is missing (no reply yet, quote needed, proposal PDF not made, email not configured, marked not a lead, converted to a project or task). `?enquiry=<id>` opens an accessible drawer over the list, so closing keeps the list position. Owner tools (pipeline, quote, proposal PDF, exact-email approval, not a lead) open in modals driven by `?panel=…`; validation errors keep typed input, and the proposal send modal shows the exact recipient, subject, body and attachment before approval. Staff see staff-safe steps only and never receive quote amounts, proposal state or lead state. `?filter=all|new|active|won|lost` filters the list. Starting a task links to Today prefilled, starting a project links to `/projects/new?enquiry=<id>`, and the proposal queue still uses `studio_queue_quote_document` with owner-only retry.

## Projects and the Project Supervisor

Create a project in Studio Desk or start it from an enquiry. The project form carries over the enquiry reference and lets staff review the client name, company and brief before saving. Studio Desk owns project records in its own Supabase project.

Holly Daze can review a brief when the model is configured. Proposed facts carry a passage from the source brief and stay in review until a staff member applies them. The review adds missing facts and preserves existing values. The Project Supervisor panel asks John for the gaps, and his answers update the relevant fields. The Projects overview shows rooms, the seven design stages, progress, key facts, team, final sign-off and recent activity.

After emailing an AutoCAD drawing to the client, open **Drawing issues** on the project and record the drawing reference or DWG filename, revision and date emailed. Add the subject to help the team find the message in Sent mail. The register shows recent issues first. Owners can mark a mistaken entry as recorded in error and staff can then record the corrected revision. The register is available to MFA-verified Desk staff and is excluded from public project links.

Use **Decisions and changes** to record a design decision or scope change, optionally with a deadline, cost and programme impact, and a link to an issued drawing. Staff can edit open decisions. Owners record an outcome with its date and evidence. **Projects → Open decisions** surfaces blockers across the studio. See the [project operations plan](docs/project-workflow.md) for the follow-on procurement, client pack and Robin Banks workflows.

The sign-off panel tracks requests internally. It opens for eligible projects once the recorded open snag count is zero. The owner records the client's approval evidence and completes the project.

The project page opens with **Needs attention**: blocking and overdue decisions, brief facts waiting for confirmation, missing project facts, drawing register gaps, open snags and sign-off readiness. Each item names who must act (studio team or owner only), any due date, why it matters and the one next step. Blocking decisions come first, then items needing a check. The seven design stages appear as a compact rail with the current stage and progress in words. All forms open in accessible dialogs driven by `?panel=…` (plus `decision`, `issue` or `field`), so refresh, Back and shared links reopen the same dialog and closing returns to the same place; validation errors keep typed input.

Blank cost or programme impacts read as "to confirm"; a recorded zero reads as no extra cost or time. Staff add and edit open decisions and drawing issues; only the owner records decision outcomes, sets client payment status, records sign-off evidence and completes the project, and manages the client link. Open decisions at `/projects/decisions` can be filtered to Blocking work or Overdue, and each primary action opens the exact outcome or edit dialog on its project.

The project page also shows linked open tasks from Today with a prefilled "Start a task on Today" link, live Procurement totals and flagged items from `/sourcing?project=<id>`, owner-only Finance totals for the project (staff see an owner-only explanation and a Submit an expense link), and the client portal. The page refreshes every 60 seconds and when the tab becomes visible. Starting a project from `/projects/new?enquiry=<id>` shows the source enquiry and prefills title, type, client and brief; creating it saves the reference and links `source_enquiry_id` when the enquiry has a pipeline row.

## Finance and expenses

The **Finance** page is the studio ledger. Staff can submit an expense for a project or studio overhead. Owners see every row and the three totals; staff see only their own submissions and never see the ledger, totals or CSV.

Each row shows the supplier, reference, amount, state, missing-piece chips (possible duplicate, committed not invoiced, invoiced not paid, no receipt link) and one plain next step with the primary action on the row. **Details** opens the full record in an accessible dialog without leaving the page. Actions open URL-backed dialogs and keep the selected date range, project and receipt filter: record an invoice date, mark paid, add or edit the HTTPS receipt link, review a possible duplicate against the matching rows, void with a reason, add an expense, choose a date range, and open the exact rows behind each total. Closing a dialog returns to the same place and scroll position.

Owners can add or fix receipts on any non-voided row; the member who submitted an expense can add or fix the receipt link on their own row (`studio_expense_set_receipt`). Recording invoice dates, marking paid and voiding stay owner-only. Voided rows stay in the ledger with their reason and are excluded from totals and warnings. The three totals explain what they count: open commitments and invoices to pay count every open row for the project or studio across all dates; paid counts rows whose payment date is in the selected range. Clicking a total lists those exact rows. **Download CSV** exports the selected date range and project; voided rows stay for the audit trail. The receipt stays in your document store; the Desk stores the HTTPS link only.

Apply [20261212800000_finance.sql](supabase/migrations/20261212800000_finance.sql) and then [20261229100000_expense_receipt_link.sql](supabase/migrations/20261229100000_expense_receipt_link.sql). Owners can open a project's finance page from **Project costs** on the project; the project filter is kept through every action and dialog. All amounts are calculated in pence and shown in GBP.

## Company knowledge and documentation

The **Knowledge** tab holds company policy, terms, process notes and templates. It is available to every signed-in member. Documents live in the dedicated Studio Desk database, not in GitHub. Vercel runs the app but does not keep files between requests; the database is the persistent store.

- A new document is saved as **needs review**. Agents do not receive it until an owner approves it for general use.
- A revision keeps the approved copy in use while the new text waits for review. Each revision has a change note, author and approval record. Approval supersedes the earlier revision.
- Only an owner can approve or reject. A rejection keeps the previous approved copy in use.
- Agents receive approved documents as reference in their drafting prompt. They are told not to invent policy or terms when the reference does not answer a question.
- **Pat Mabaq**, the Documentation Writer, drafts a document from a decision. Send a task to Pat Mabaq from the task review, or ask her from the Knowledge tab. Save her draft as a review document when it is ready.

Database storage keeps every revision private and auditable. If a document needs a file, such as a signed PDF, keep it in the existing private attachment bucket and link it from the document text.

## Email templates

The **Templates** tab holds reusable email text by use case: enquiry reply, consultation booking, quote, project update, payment, handover and general messages. A template has a name, a use case, a subject and a message. Field names in double braces, such as `{{client_name}}`, become inputs when someone sends from the template.

- A new template or revision starts as **needs review**. Only an owner approves it, and only an approved version can send. A revision waits while the approved copy stays in use. Each change keeps its note, author and approval record.
- Open a task on Today and choose **Send from a template**. Fill the recipient and fields. The form shows the exact subject and message before approval. The owner confirms the exact message, and the queue records the template version.
- Template email uses the existing approved-email queue and Resend sender. The exact-message approval, retry lease and idempotency key still apply.

Templates live in the Studio Desk database, not GitHub. The fields are filled at send time; the stored template keeps its field names.

## Growth, marketing and missed opportunities

The owner-only **Growth** tab is the commercial view of the studio. It keeps four records in one place:

- **Leads** have a name, channel, possible value, next step and next date. Move a lead through New, Scoping, Proposal, Won or Lost. Record a lesson when the work is won or lost.
- **Campaigns** have a goal, channel, dates, budget and status. Mark one live while the work runs. Notes record what happened; the system does not invent results.
- **Channels** count leads, possible value, won value and win rate for each channel. Record the channel on every lead, including Instagram, Pinterest, referral and repeat clients. The table then shows where work really comes from.
- **Keep in touch** lists open leads with no contact for 14 days. Use an approved email template to send a short note.

The **Owner briefing** at the top of Today uses these records. It gives John the next useful actions in plain English: work decisions, words to approve, leads to follow up and website ideas. The week strip shows work finished, emails sent and possible work in the pipeline.

**Thai Poe**, the Marketing & Social agent, writes a short campaign plan for review. Ask her from Growth. She does not post, spend or invent reach.

## Customer questions and public answers

The owner-only **Questions** tab is where every customer question waits. A question can come from email, the website, a phone call or a conversation. Each one gets a suggested reply built only from approved Knowledge documents and earlier approved answers. The suggestion is always marked **Not sent**. John can change the public wording and the answer, publish it with **Approve and publish**, or close it with **No answer needed**. Publishing removes it from the waiting list and adds it to the public answers page. The Today briefing shows how many questions are waiting.

The public page is `/answers`. It is a plain, mobile-first help page grouped by topic and searchable by word. It reads only the public question and answer, category and answer date. Customer names, email addresses and internal notes are never returned. The public question is editable before publishing so an email address or private detail can be removed; the server rejects a public question that still contains an email address.

The owner-only **Questions** page at `/questions` lists waiting questions with the asker, source, date, the one next step, and chips for wording check, privacy check, email reply and approved Knowledge gaps. **Review and approve** opens an accessible dialog with the customer question, the suggested reply marked **Not sent** with its evidence (approved Knowledge title, version and excerpt, or the earlier approved answer), editable public wording with a live privacy check that blocks email addresses, the answer, and the exact customer email (recipient, subject and body) before approval. **Approve, send and publish** uses the existing `studio_answer_question_reply` function; with no email address it publishes only. When approved Knowledge does not cover a question the dialog says so and offers to ask Pat Mabaq for a document (owner-only task, no customer details). Answered questions open a detail dialog with the reply state (queued, sent, needs attention), a link to `/answers#answer-<id>`, and a copy-link action; closed questions stay readable. `?question=<id>` and `?add=1` keep dialogs open across refresh and Back, and publishing revalidates `/answers` and the Studio brief. No new migration is required. The public `/answers` page still returns only the public question, answer, topic and answer date.

Real data lives in **`studio_questions`**. Apply [20261211193000_customer_questions.sql](supabase/migrations/20261211193000_customer_questions.sql) before deploying. The migration adds owner-only row policies, owner review functions and the read-only `studio_public_questions` function. The same view and actions run against the preview demo store when `STUDIO_DEMO_ENABLED=true` and real authentication is absent, so the sample flow approves and publishes without separate mock code.

## Public pages, search and analytics

`/book` and `/answers` are public. They are the only pages that search engines may index. Every other route sends `X-Robots-Tag: noindex, nofollow`, and the private workspace keeps `robots: noindex` in its metadata. The Desk serves `/robots.txt` and `/sitemap.xml` from [app/robots.ts](app/robots.ts) and [app/sitemap.ts](app/sitemap.ts); both list only `/book` and `/answers`. Absolute URLs use `STUDIO_DESK_URL` when it is a bare HTTPS origin, otherwise `https://own-studio-desk.vercel.app`.

`/book` and `/answers` load Vercel Web Analytics through [app/public-analytics.tsx](app/public-analytics.tsx). It records page views and referrers for those two pages only. It does not load on private, sign-in, client, token or API routes. No new environment variable is needed. Enable **Web Analytics** for the Vercel project in the Vercel dashboard; until it is enabled, the script receives no events. The script sets no advertising cookies and builds no personal profile.

## Customer follow-ups

The owner-only **Follow-ups** tab keeps every customer who needs a word from John in one calm list. Each person has a reason: **Waiting on a reply**, **Due a check-in** after a past job, or **Went quiet** after asking. The page groups the due list by reason and says in plain English why each person is there.

Each entry has one primary action, **Mark as contacted**. It records the date, removes the person from the due list and moves them to **Recently contacted**. **Snooze** offers 7, 14 or 30 days and brings the person back on that date. **Close** ends the thread. The Today owner briefing shows how many customers are due today and links straight to the list.

Most entries make themselves. When final sign-off records a project as **Completed**, one check-in appears six weeks after the finish date, named for the client. A new enquiry with no pipeline row yet makes one **Waiting on a reply** for today. A brief unanswered for three days, or a quote unanswered for five, makes one gentle nudge. **Won** and **Lost** enquiries make none. Automatic cards say **From a finished project** or **From a new enquiry**, so John can see why they are there. The rules run when Follow-ups opens and in the scheduled worker. They never duplicate an entry, and a closed entry stays closed. No more than five automatic entries sit in today’s list; the rest wait in **Due soon**.

Each follow-up card says why the person is here, where an automatic entry came from (for example **From a finished project · Six-week check-in**, **Review ask (eight weeks)** or **Added manually**), the named quote when one was sent, the one next step and what happens automatically next. **Write a message**, **Snooze**, **Close** and **Details** open accessible dialogs driven by `?followup=<id>&panel=preview|message|snooze|close`, so refresh, Back and the Studio brief links reopen the same person and closing returns to the same place. The composer shows the editable recipient, subject and body with the exact-message approval checkbox and keeps typed input on errors. When email is not configured it says so plainly and links to Integrations instead of pretending to queue; the card still allows **Mark as contacted**. Snooze choices show the exact return date. Due now, recently contacted, snoozed, due soon and closed states are separate sections, and an unavailable load is shown as unavailable rather than as an empty list. No migration or environment change is needed for these screens.

Real data lives in **`studio_followups`**. Apply [20261211203000_customer_followups.sql](supabase/migrations/20261211203000_customer_followups.sql) and [20261211230000_followup_automation.sql](supabase/migrations/20261211230000_followup_automation.sql) before deploying. The first migration adds owner-only row policies and security-definer functions for create, contact, snooze and close. The second adds the finish date to projects, the status change date to enquiries and the source fields that make automatic entries safe. Customer emails and notes stay in this table and are never returned by a public function. The same view, actions and rules run against the preview demo store when `STUDIO_DEMO_ENABLED=true` and real authentication is absent, so the sample flow works without separate mock code. Delete `/tmp/studio-demo-followups.json` to reseed the sample list.

## The business loop

The owner-only **Studio brief** at `/brief` is the Monday read. It counts new enquiries, questions waiting, follow-ups due, work won and lost, finished work, sent email and the next seven days. Every figure and watch item opens the exact records behind it, with one primary action per record: reply to a waiting question, send a reviewable follow-up message, open an enquiry, read a lost-lead lesson, inspect a website idea or open a lead or campaign in Growth. The focus card names the one next step. **Email me this brief** shows the exact recipient, subject and message before queueing; the brief is queued only through the existing `studio_notifications` path (kind `weekly_brief`) and refused when owner email is not connected or records could not be loaded. Missing data is shown as missing, never as a clear week. Dialog state lives in `?open=` so refresh and Back keep your place. The worker still queues one brief each Monday morning; on the Hobby plan, call the worker from an external scheduler. It never sends without the same exact-message approval as every other email. Question replies and follow-up messages can also be approved from the Studio brief through the same owner-only question function and follow-up queue; no new migration is required.

**Questions** now records the customer email and shows the exact reply before approval. **Approve, send and publish** adds the answer to the public page and puts the email in the approved-email queue in one step. The reply state follows the queue: queued, sent or needs attention. If no email is on record, the answer publishes and the page says why no email was sent.

**Follow-ups** can send a message from the card. The draft is editable, the exact recipient, subject and body are shown before approval, and the message uses the approved-email queue. A separate review ask appears 56 days after a finished project, after the six-week check-in. It is a second entry and can be closed. The card names the quote when one was sent.

**Enquiries** store a quote amount and date on the pipeline row. The follow-up nudge names the amount. **Not a lead** removes the automatic lead and remembers the choice, so a repeated sync does not bring it back.

**Growth** has campaign results, a monthly **What we missed** review with one saved focus, a **Slipping through** watch list, and a simple social plan. Campaign results link leads to a campaign and count leads, possible value, won value and win rate. The social plan records the idea, date, channel and result; the Desk does not post or invent reach.

**Customers** at `/customers` shows one person across enquiries, projects, questions, follow-ups and leads, with a single next action. Names on Follow-ups, Questions, Enquiries and Growth open the record. The sidebar search at `/search` finds tasks, projects, questions, follow-ups and leads, and opens a matching customer.

Apply [20261212090000_business_loop.sql](supabase/migrations/20261212090000_business_loop.sql). It adds the question reply and follow-up message columns, the outbox links, the enquiry-to-lead source and skip records, quotes, social posts, monthly reviews and the two owner-notice kinds. All new records are owner-only, and every write goes through a security-definer function with the existing membership and MFA check. The preview shows the same screens with sample records.

## Choose an AI provider

An owner saves the provider, key, model and optional base URL in **Integrations → Agent drafts**. The Desk uses the provider’s OpenAI-compatible Chat Completions endpoint for every provider except Anthropic Claude, which uses the native Messages API. The provider’s own token usage is recorded against the monthly budget. A custom endpoint must use HTTPS; HTTP is accepted only for loopback addresses such as a local Ollama install.

Model IDs change. Leave the model blank to use the provider default, or enter the current ID from the provider. Switching provider does not change queued work: the next draft uses the new settings after the saved settings deploy.

## Email, brief intake and AI

| Connection | Setup |
| --- | --- |
| **Email intake** | Resend sends every address on the verified receiving domain to `/api/mail/inbound`. The owner configures up to two inbox routes in **Integrations → Mailboxes**. The routes are stored in Vercel as `STUDIO_MAILBOX_CONFIG`, never in Git. Each route names its address, receiving agent, sending agents and purpose. Configure the `email.received` webhook and its signing secret, plus a server key that can retrieve received mail. Plain text becomes a review item. `STUDIO_INBOUND_ADDRESS` remains an optional legacy fallback. A project brief review email sent from the Desk carries a Reply-To token (`mailbox+r-<outbox id>@domain`). A direct reply is matched by that token, or by the reply subject and sender to a recent sent email, and reopens the matched review for Holly Daze with the reply text. The Quiet Desk sheet then offers to apply the new details from the reply to the project. |
| **Approved email** | Verify the sender in Resend, then configure a sending-only key. The Desk sends from `Own. Studio Desk <desk@ownsupport.co.uk>`; `STUDIO_FROM_ADDRESS` overrides it. An MFA-verified owner enters or edits the exact email, confirms it, and queues it. The worker reads that immutable approval and uses a stable provider idempotency key. A refused send records the provider’s reason on the queue row and shows it in Integrations, Today and the quote panel. **Retry send** claims that one row and sends it again with the same message, sender and idempotency key. A row with a provider id cannot be retried; a second click loses the claim and says the email is already sent. **Send a test email** in Integrations checks the key and sender without adding a client email. If the outcome is uncertain past the retry window, check Resend before sending again. |
| **eDesign brief intake** | The source website can POST approved brief summaries to `/api/brief`. Set matching `STUDIO_BRIEF_WEBHOOK_SECRET` values in the two services, and follow the event contract below. Both brief and email intake await staff review before entering the AI queue. |
| **Model** | The default is DeepSeek 4.1 Flash: set `STUDIO_AI_PROVIDER=deepseek`, `STUDIO_AI_API_KEY` and `STUDIO_AI_MODEL=deepseek-flash`. Every agent uses this one shared model. Supported providers: Anthropic Claude, OpenAI, DeepSeek, OpenCode Zen, OpenRouter, Google Gemini, Groq, Ollama and any custom OpenAI-compatible endpoint (`STUDIO_AI_BASE_URL`). The old `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL` still work. Queued tasks send the task title, service lane, supplied brief text, approved company reference and handoff context to the model. The agents produce text for review and may recommend one handoff. A blank JSON reply is retried once, and a provider failure returns the task to the queue without using an attempt. Staff can move tasks to manual review from Today. |
| **Owner notifications** | Set one internal recipient in `STUDIO_OWNER_NOTIFICATION_EMAIL` and use the existing verified Resend sender. Optionally set `STUDIO_DESK_URL` to the HTTPS desk address. Notices contain only generic action text or counts. Alerts are deduplicated per task or email. The digest is not scheduled on the Hobby plan; call it from an external scheduler when needed. |
| **Scheduler** | Set `CRON_SECRET` with at least 32 random characters. On the Hobby plan, Vercel schedules only the daily `/api/site-scan`; call `/api/cron` by hand or from an external scheduler. This Desk uses Supabase pg_cron to call `/api/cron` every 12 minutes, call `/api/digest` at 07:00 and 08:00 UTC, and prune worker runs and its own run log after 30 days. A staging run can call the endpoint with `Authorization: Bearer <staging cron secret>`. Jobs are leased, checked against their lease token, and retried within bounded limits. Check the Vercel run logs if queue items are delayed. |

Two routes cover the shared addresses. **Enquiries** emulates a customer using the Own. website **create your brief** form: new mail becomes an eDesign task for its configured receiving agent, with the same review and draft flow. **Team** is the shared team address: new mail becomes a Studio task for its configured receiving agent so they can delegate it or pass it to the owner. The team route can let every agent send from that address. Resend has no separate mailbox object for each address: every address on the verified domain reaches the one `email.received` webhook, and the Desk chooses the route by recipient. The per-address routes and agent permissions therefore live in Vercel. The owner can change the address, receiving agent, sending agents and enabled state in **Integrations → Mailboxes**; the form saves the JSON to Vercel. The owner still approves every outbound email. Use **Send test email** on a saved route to check delivery and receiving. Use **Create receiving webhook** to create or find the Resend `email.received` webhook and save its signing secret. Use a Resend Full access key for **Create receiving webhook**. A Receiving-only key can read mail if you create the webhook in Resend yourself. The Marketplace send-only key cannot read received mail or manage webhooks. Deploy the saved Vercel settings before relying on changed routes.

Integrations shows the latest worker run, the most recent error category and client emails sent since midnight in London. After three consecutive failed runs the worker queues one alert for the configured owner. A successful run resets the streak. Set an uptime monitor on `/api/health` to cover a stopped scheduler or unavailable database or mail provider. This endpoint returns `200` for a healthy worker and `503` when its status is failing, unavailable or overdue by more than 25 minutes (two missed 12-minute calls). A run stuck for over two minutes also returns `503`.

The studio's model budget defaults to 100,000 tokens per London calendar month. Set `STUDIO_MONTHLY_TOKEN_CAP` to change it. A draft reserves capacity before calling the model and records actual usage when the provider reports it. Uncertain calls retain their reservation until the month rolls over. Review and email continue if automated drafting is paused by the budget.

To enable owner push, generate a VAPID key pair with `npx --no-install web-push generate-vapid-keys` and set `STUDIO_VAPID_PUBLIC_KEY`, `STUDIO_VAPID_PRIVATE_KEY` and a `mailto:` contact in `STUDIO_VAPID_SUBJECT` in Vercel. Open Integrations on each device and opt in. On iOS and iPadOS, install Studio Desk from the browser's Share menu with Add to Home Screen before opting in. The service worker serves notifications and keeps private workspace content out of offline caches.

### Brief event contract

POST a JSON object with `eventId` (stable per brief submission), `reference` (Own. enquiry or related work reference), `title`, and `summary`. Optional `reviewBy` is a UK calendar date in `YYYY-MM-DD` format. Sign the exact body bytes with HMAC-SHA256 over `<unix-seconds>.<body>`, and send the lowercase hex signature as `X-Own-Signature` and the timestamp as `X-Own-Timestamp`. A successful or duplicate submission returns `204`. Reuse the event ID and sign again on transport retries. The signed request expires after five minutes.

The website server can include `attachments` in the signed JSON, with `{ "name", "mediaType", "base64" }` for each file. Use the same signing secret on the website server and Desk. Desk accepts up to five files totalling 3 MiB per email or brief. Supported formats are PDF, DOCX, PNG, JPEG and WebP. Unsupported attachments in email are skipped with a note on the task. The brief endpoint returns `415` for unsupported file content and `413` for oversized briefs.

Attachments are stored in the private Desk bucket and available for download to members who can open the task. After staff request a draft, the worker can use bounded text excerpts from DOCX and the first eight pages of a PDF. Scanned PDFs and photos remain available for manual review. Attached files expire after 90 days. The scheduled worker removes expired files, unfinished uploads after a day, and files from deleted tasks. Keep originals in the studio's source systems if they are needed for longer.

## Mail queue HTTP API

An outside tool can read the mail queue and retry one row over HTTP. Zapier, Make, a cron job or a custom script only needs the integration token. Generate at least 32 random characters for `STUDIO_MAIL_API_TOKEN` and set it in the server environment. The token is never sent to the browser. Treat it like the sending key: anyone with it can read the queue and trigger approved retries. When the variable is empty, both endpoints return `503 api_not_configured`.

Send the token as a bearer token on every request:

```sh
curl -H "Authorization: Bearer $STUDIO_MAIL_API_TOKEN" \
  "https://desk.example.com/api/v1/mail/queue"
```

Every response is JSON with `cache-control: no-store`. Machine-readable errors use this shape:

```json
{ "error": { "code": "already_sent", "message": "This email is already sent. No second copy was sent." } }
```

### List queue rows

`GET /api/v1/mail/queue?status=attention&limit=20`

`status` is optional and accepts `queued`, `sending`, `sent` or `attention`. `limit` is optional and accepts 1 to 100; the default is 50. The newest approval is first. The message body is not returned.

```json
{
  "data": [
    {
      "id": "b3f1c2d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
      "recipient": "client@example.com",
      "subject": "Your quote from Own. Interior Design (v5 · ENQ-101)",
      "status": "attention",
      "attempts": 2,
      "failure_reason": "Resend refused the email: The example.com domain is not verified.",
      "provider_id": null,
      "approved_at": "2026-12-12T09:15:00+00:00",
      "claimed_at": "2026-12-12T09:15:04+00:00",
      "sent_at": null,
      "task_id": null,
      "question_id": null,
      "followup_id": null,
      "quote_document_id": "7d08bfdf-757f-46cd-b491-b6649aa1ebde"
    }
  ],
  "count": 1
}
```

`count` is the number of rows in this response, not the whole table.

### Retry one row

`POST /api/v1/mail/queue/{id}/retry`

The optional `Idempotency-Key` header is recommended. Use 8 to 200 printable characters with no spaces.

```sh
curl -X POST \
  -H "Authorization: Bearer $STUDIO_MAIL_API_TOKEN" \
  -H "Idempotency-Key: retry-enq-101-2026-12-12" \
  "https://desk.example.com/api/v1/mail/queue/b3f1c2d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d/retry"
```

A successful send returns `200` with the updated row:

```json
{
  "data": {
    "id": "b3f1c2d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
    "recipient": "client@example.com",
    "subject": "Your quote from Own. Interior Design (v5 · ENQ-101)",
    "status": "sent",
    "attempts": 3,
    "failure_reason": null,
    "provider_id": "01a26821-3496-7671-b5ef-269c7158a65f",
    "approved_at": "2026-12-12T10:01:00+00:00",
    "claimed_at": "2026-12-12T10:01:00+00:00",
    "sent_at": "2026-12-12T10:01:02+00:00",
    "task_id": null,
    "question_id": null,
    "followup_id": null,
    "quote_document_id": "7d08bfdf-757f-46cd-b491-b6649aa1ebde"
  }
}
```

The retry uses the stored approved recipient, subject and body. It uses the same sender default and the same `studio-mail/<row id>` idempotency key as a first send. A provider refusal returns `502 provider_refused` with the exact `failure_reason` in the message, and the row stays in `attention`.

A retry is allowed only when the row has no provider id and it is in `attention`, has been queued for 20 hours or failed five times, or has been stuck in `sending` for four minutes. The approving owner must still be enabled. Otherwise the call returns `409` with a plain reason and no provider request:

| Status | Code | When |
| --- | --- | --- |
| 200 | - | Sent, or the stored result of this idempotency key |
| 400 | `invalid_query` | Unknown `status` or a `limit` outside 1 to 100 |
| 401 | `missing_token` / `invalid_token` | No bearer token, or a token that does not match |
| 404 | `not_found` | No queue row has that id |
| 409 | `already_sent` | The row has a provider id; no second copy is sent |
| 409 | `in_flight` | Another claim is sending the row now |
| 409 | `not_ready` | A fresh queued row cannot be retried yet |
| 409 | `owner_unavailable` | The approving owner is disabled or missing |
| 409 | `idempotency_in_progress` | The first request with this key is still running |
| 409 | `idempotency_conflict` | The same key was already used for another row |
| 422 | `invalid_id` | The id is not a UUID |
| 422 | `invalid_idempotency_key` | Bad `Idempotency-Key` header |
| 500 | `database_error` | The queue could not be read or claimed |
| 502 | `provider_refused` / `send_unconfirmed` | Resend refused the send, or did not confirm it |
| 503 | `api_not_configured` / `database_not_configured` / `send_not_configured` | A required server setting is missing |

### Duplicate safety

The row claim is one atomic database update. Only one request can take a retryable row; every other request gets `409` and never calls Resend. A row with a provider id can never be claimed again, so two clicks or two tools cannot send two copies.

`Idempotency-Key` adds a second guard for callers that retry after a timeout. The first request stores its final response. A repeat with the same key and row returns that stored response with `"replayed": true` and the original status code. A repeat while the first is still running returns `409 idempotency_in_progress`. The same key on a different row returns `409 idempotency_conflict`. Resend also receives the stable `studio-mail/<row id>` key, so a lost response cannot produce a second delivery.

## Runbooks and records

Operator procedures live in [docs/runbooks](docs/runbooks):

- [Auth recovery](docs/runbooks/auth-recovery.md) and [passkey rollout](docs/runbooks/passkey-rollout.md) for sign-in and member access.
- [Backup and restore](docs/runbooks/backup-restore.md) for Supabase recovery (owner targets: RPO 24 hours, RTO 4 hours) and the drill record.
- [Release and rollback](docs/runbooks/release-rollback.md) for production promotion, alias rollback, flag-off and the release gate.
- [Incident response](docs/runbooks/incident-response.md) for containment, assessment and notification.
- [Operations](docs/runbooks/operations.md) for the pg_cron worker, the `/api/health` uptime monitor and the Vercel plan risk acceptance.

[Data retention and deletion](docs/data-retention.md) lists how long each data set is kept and how it is removed. Owner risk acceptances are recorded in [ops/risk-acceptance.md](../ops/risk-acceptance.md).

## Verify before connecting studio data

The owner can export tasks, approvals and history from Integrations, or delete a finished task and its stored email content from Today. The studio's default is to review completed email threads for deletion after 90 days. Keep records that remain needed for active work, bookkeeping or a documented hold. Owner review controls email removal. The deletion event remains in history without the email content.

- Create test owner, staff and customer identities. Verify an unauthorised identity fails to open Today or read task rows. Verify a staff account cannot access Finance or queue email, and that a disabled member loses access.
- Try a sample brief, a sample email and a verified test recipient. Confirm each intake event yields one task and only the owner's approved message is eligible to send.
- Confirm the source reader sees only the enquiry view and the staff account sees no credentials. Keep card information in the source systems. Review client-data processing with your providers before using real inputs.

The automated SQL tests exercise row policies, lease recovery, approval permissions and the source reader in local Postgres via PGlite. The fixture preview covers navigation and review layout with synthetic data.

## Internal channels and Slack

The **Channels** page gives the studio one internal chat per agent and a shared studio room. Each agent has its own channel (Michael, Pam, Meredith, Oscar, Nick, Iris and Angela), and the Studio team channel holds everyone. Oscar's channel is owner-only, like his finance work, so staff do not see it.

Post a message in an agent's channel to talk to that agent directly. In the Studio team channel, mention an agent with `@name` to ask that agent, or write without a mention and Michael answers. Each human message queues a reply turn for the chosen agents. The `/api/cron` worker claims the turn, gives the agent the channel history, its open tasks and short PDF or Word excerpts from the message's files, then posts the reply with the shared Desk model. A reply may include a handoff: the worker then queues a task for the next agent (Michael by default, a direct hop only with an exception reason, never Oscar), and the handoff appears in the receiving agent's channel. Existing task handoffs also post into the receiving agent's channel. Their chain, hop limit and owner-only finance rules stay the same.

### Connect Slack

An owner signs in and opens **Integrations → Slack channels**. Create a Slack app with the scopes and event subscriptions listed in that panel, set the Request URL to `https://<desk-domain>/api/slack/events`, install it in the workspace and save the shared bot token and signing secret through the Vercel settings form. Add John's Slack member ID so his posts show as John and Oscar's owner-only channel accepts his posts. Each agent posts with its own bot name and avatar. To give an agent a separate Slack app, save an optional bot token for that agent. Select **Create and link Slack channels** to reuse or create `studio`, `michael`, `pam`, `meredith`, `oscar`, `nick`, `iris` and `angela` and store each channel ID, or link a channel ID by hand. Then invite the Desk bot to each linked channel.

Oscar's owner-only channel is linked to a private Slack channel (`#oscar`). The bot creates it as private when the app has the `groups:write` scope; Slack shows a `name_taken` error when a private channel with that name already exists. A private channel stays hidden from the app until the Desk bot is invited to it in Slack. After the invite, select **Create and link Slack channels** again or paste the private channel ID (it starts with `C` or `G`). Private channel events arrive as `message.groups` and the bot needs `groups:read` and `groups:history`. Only John's Slack posts are accepted in Oscar's linked channel.

Messages posted on the Desk in a linked channel are queued on the message and sent by the worker to Slack. An agent reply to a Slack message stays in its thread. Inbound events at `/api/slack/events` are verified with the signing secret (five-minute window) and accepted after the quick reply, so Slack retries do not block. The unique Slack channel and timestamp pair keeps one copy of each message, and bot messages are ignored. Messages from a linked Slack channel appear in its internal channel. Any workspace member can send a direct message to the Desk bot; it comes into the Studio team channel, or into an agent's channel when the message goes to that agent's own bot. A group DM that includes the Desk bot (`message.mpim`) also comes into the Studio team channel, and so do private channels where the bot is a member. Agent replies return to the Slack channel, direct message or group DM where the message started, even when the internal channel is not linked to Slack. A new Slack message gets its reply at once; anything left queued or failed is sent by the 12-minute worker. The Channels page marks a reply that is waiting for the backup worker. Oscar's owner-only channel still accepts only John's messages. To turn on direct messages in Slack, enable the app's Messages tab under **App Home**.

### Share files and videos

Messages can carry up to five images, documents or videos: PNG, JPEG, WebP, GIF, PDF, Word, plain text, MP4, WebM and MOV, up to 25 MB each. On the Desk, the browser asks for a short-lived signed upload URL, uploads each file straight to the `studio-files` site storage, and then posts the message with file metadata. The server checks the channel path, size and file signature before saving the message, so the 25 MB limit does not pass through the Vercel function request limit (about 4.5 MB). Files shared in Slack are downloaded with the bot token and uploaded to the same storage. Long Slack text is cut at 8,000 characters with a note. Files the Desk cannot keep (unsupported types, external links, files over 25 MB, or files after the first five) get a note in the message. `/api/files/<id>` serves each file to a signed-in member who can read its channel.

Apply migrations `20261231090000_studio_channels.sql`, `20270101090000_slack_dm_group_replies.sql` and `20270101100000_slack_followups.sql`, then set the variables from the Slack section of [.env.example](.env.example). The first migration widens the `studio-files` bucket and `studio_files` checks for the new media types and size; the second routes agent replies back to the Slack direct message or group DM that started them; the third adds one-time failure alert marks and the `alerts` worker error kind. The 12-minute worker sends one short email to `STUDIO_OWNER_NOTIFICATION_EMAIL` through the approved sender when a reply turn fails or a Slack send gives up. The worker reports `chat`, `slack` and `alerts` failures on the Integrations page with the other queue errors.
