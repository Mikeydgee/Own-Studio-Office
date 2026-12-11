# Own. Studio Desk for the web

A private web adaptation of the Own. desktop fork. Michael coordinates Client & Briefs, Project Supervision, Finance & Bookkeeping and Digital & IT. Staff can open a task from Today or create one from a website enquiry reference. Model output appears in a review next to the original brief. The owner can approve the exact recipient, subject and message for sending.

## Run locally

```sh
npm ci
npm test
npm run typecheck
npm run build
STUDIO_DEMO_ENABLED=true npm run dev
```

Open `/preview` on the development server for a sample-only walkthrough. Production builds return 404 for this route even when the sample flag is set. The real routes require a configured Supabase project and staff account. The fixture never reads the database and turns off when the studio Auth settings are present.

The Office tab shows each role's current task and open workload. Finance stays visible only to owners. A running draft gets a remaining-time estimate once its role has at least three usable completed drafts from the past 30 days. Queued tasks and review decisions show their state and any review date.

## Set up Supabase and Vercel

1. Create or select a **dedicated Studio Desk** Supabase project. Apply the numbered [Studio Desk migrations](supabase/migrations) using the workflow below. They create the Desk tables, explicit Data API grants, row policies and queue functions. It does not alter any existing Own. website tables.
2. In Supabase Auth disable public signup and set the **Magic Link** email template to the [Studio Desk sign-in code template](supabase/templates/magic-link.html), which uses `{{ .Token }}`. The local Supabase configuration already points to this file. For a hosted project, set the subject to `Your Own. Studio Desk sign-in code` in Authentication email templates. Use Supabase’s built-in test sender for eligible organisation members or configure custom SMTP for other recipients. Add named users from the Auth dashboard. Grant membership in the SQL editor using their verified Auth user IDs:

   ```sql
   insert into public.studio_members (user_id, role)
   values ('00000000-0000-0000-0000-000000000000', 'owner');
   ```

   Replace the UUID with the actual Auth user ID. Use `staff` for workspace access without Finance or sending privileges. The first sign-in prompts for an authenticator. To withdraw access, set that user's `enabled` flag to `false` and revoke their Auth sessions. Configure a short Auth access-token lifetime appropriate for staff use.
3. Import this fork into Vercel as a **separate project**, with **Root Directory `web`**, Node.js **24.x**, and a plan that permits commercial use and five-minute Cron Jobs. Configure the intended branch and domain. Verify the setup with staging credentials before pointing the domain at the live deployment.
4. Set the variables from [.env.example](.env.example) in Vercel. The dedicated project's URL and publishable key are used by the server to act as the signed-in user. Put `SUPABASE_SECRET_KEY`, model and connector credentials, and webhook secrets in Vercel's sensitive variables. Keep them out of source, browser variables and logs. Assign production credentials to Production only. Generate a separate random secret of at least 32 characters for each webhook or cron purpose.

`SUPABASE_SECRET_KEY` permits background jobs to update Desk state. It is a high-privilege credential for the **dedicated Desk project**. Provide the existing Own. database through the read-only connection below.

### Configure integrations from the Desk

Bootstrap Vercel management once for the dedicated Desk project. Enable Vercel’s system environment variables and deploy from source. On the current Desk domain, sign in as an MFA-verified owner and open **Integrations → Vercel settings**. Enter a team-scoped Vercel access token that can read the deployment, edit project variables and redeploy. Enter the team ID if the form asks for it. The Desk verifies the project and saves the token as Sensitive in its Vercel **Production** environment. On the separate staging project, **Production** is the staging site’s stable domain. [Vercel access tokens](https://vercel.com/docs/rest-api#creating-an-access-token)

Sign in to the current Desk domain as an MFA-verified owner and open **Integrations → Configure**. Enter the settings you want to update and select **Save to Vercel**. Blank fields keep existing values. Existing values are write-only in the Desk, and secrets are saved as Sensitive in Vercel. The app confirms before updating a variable shared across environments and preserves its scope. Choose **Deploy saved settings** to rebuild the current source deployment with the saved settings. A prebuilt deployment requires a new source deployment from Vercel.

The Desk validates new Supabase keys against its current Auth project. A manual key for a Marketplace-managed Supabase setting is written to a Desk override variable so Vercel can keep syncing the original. The Own. enquiry connection accepts the dedicated read-only role on a hosted Supabase endpoint. Provider-side steps, such as setting the hosted Supabase email template, verifying a Resend sender and registering webhook destinations, take place in the provider account. The Mem0 section saves credentials for the agent memory integration.

#### Provider sign-in

**Log in with Supabase** uses the Supabase Management API consent page. In your Supabase organisation, register a project-scoped OAuth app with **Secrets Read** and the HTTPS redirect URL shown under **Supabase OAuth app setup**. The redirect path is `/integrations/supabase/callback` on the current Desk domain. Save its client ID and secret in the Desk, then deploy the saved settings. On the consent page, select only the current Desk project. The Desk reads the selected project's existing modern keys, validates them, and saves them as Sensitive overrides for the current Vercel production environment. Deploy the saved settings to activate them. [Supabase OAuth apps](https://supabase.com/docs/guides/integrations/build-a-supabase-oauth-integration)

**Connect Mem0 via Vercel** and **Connect Resend via Vercel** open each provider's hosted Marketplace setup. Select the intended Desk project when connecting the resource, then deploy. The Desk recognises the Marketplace `MEM0_API_KEY` in addition to its manual Mem0 settings. Outbound email can use the Marketplace `RESEND_API_KEY` or the dedicated `RESEND_SEND_API_KEY`, together with a verified sender. Configure the Resend receiving key and webhook signing secret in **Email intake**. [Mem0 hosted setup](https://docs.mem0.ai/integrations/vercel) · [Resend hosted setup](https://resend.com/docs/guides/vercel-marketplace-integration)

**Log in with Resend** connects an existing Resend workspace for send-only access. In Vercel Connect, create a custom OAuth connector using Resend's authorization server (`https://api.resend.com`) and enable authorization code with PKCE. Register the HTTPS redirect URL that Vercel Connect supplies with the Resend OAuth client. Set `emails:send` in both the client registration and connector, use the client authentication method registered with Resend, and link the connector to the Desk project's Production environment. Keep the OAuth client credentials and the grant in Vercel Connect. [Vercel Connect authentication](https://vercel.com/docs/connect/concepts/authentication) · [Resend OAuth](https://resend.com/docs/guides/building-a-resend-oauth-client)

In the Desk's **Approved email → Resend OAuth setup**, save the connector UID (`oauth/…`) and your Desk owner user ID, then deploy. Sign in with Resend, choose the workspace with the verified sender, and select **Check Resend connection**. The check requests a sending token and sends no email. Save OAuth sending mode when the approval queue is empty, pause new approvals until the next deployment completes, and use the same Resend workspace on both sides of a switch to preserve delivery idempotency. OAuth applies to approved email and owner notices. Receiving credentials and the webhook stay in **Email intake**. To revert, verify that the saved sending key is for the same Resend workspace, save API key sending mode and deploy. To retire a grant, revoke it in the provider or Vercel Connect. Use separate connectors for staging and live workspaces.

**Log in with Google** connects a single calendar to the Projects page. Create a Google connector in Vercel Connect and give the Desk project access in Production. Set the connector's Google Calendar scope to `calendar.events.owned.readonly`. In Google Calendar, create a separate studio calendar owned by the account that will grant access. Under **Settings and sharing → Integrate calendar**, copy its `@group.calendar.google.com` ID. In Studio Desk's **Integrations → Google Calendar**, save the connector UID (`google/…`), your Desk owner user ID and the calendar ID, then deploy. Sign in with Google and select **Check calendar access**. Use a separate test calendar and connector for staging. [Vercel Google connector](https://vercel.com/connect/google) · [Google Calendar scopes](https://developers.google.com/workspace/calendar/api/auth)

Projects shows up to eight event titles and times from the next 30 days to signed-in Desk staff and owners. The read is limited to the configured studio calendar. Private, confidential and cancelled events are omitted. Calendar data is requested on demand for the staff view and is excluded from Desk storage, agent prompts and public project links. Keep details suitable for staff sharing on the selected calendar. To end access, use **Disconnect Google** and revoke the app's access in your Google account if the provider grant remains active.

## own.site website improvements

The owner-only **own.site** page runs public GET checks against the Own. homepage, `robots.txt` and `sitemap.xml`. It checks browser security headers, title, description, canonical URL, viewport, language and missing image alt attributes. The scheduler requests a check daily at 08:00 UTC when `CRON_SECRET` is configured. The page also has a manual check and shows the last successful scan. Held suggestions remain orange and dismissed suggestions stay hidden when the same check recurs.

**Implement now** creates a work item for Nick. For the two supported header edits, the Desk can also create an `own-site/` branch and a draft pull request when the website connection is verified and the Next.js config matches the expected structure. For other changes, link the implementation's pull request from own.site once it has been prepared. Website previews should use Vercel's Preview environment with test services, test data and restricted access.

### Connect the website

1. Register a GitHub App and install it on the website repository only. Use **Contents read/write**, **Pull requests read/write** and the default metadata permission. In Vercel Connect, create a custom OAuth connector using that GitHub App's client ID and secret. Add the callback URL supplied by Vercel Connect to the GitHub App's user authorisation settings. Link the connector to the Desk project's Production environment.
2. In own.site, enter the verified website repository, Vercel Production branch, website Vercel project and team IDs, and the connector UID (`oauth/…`). Supply a Vercel token that can read the website project, domain and deployments. Store it as Sensitive. The Desk verifies that the Vercel project owns `www.own-id.co.uk` and is Git-linked to that repository and branch. Use the account that can write to the website repository when selecting **Sign in with GitHub**.
3. Allow Preview deploys for website branches beginning `own-site/`. Keep the live Vercel project linked to its verified Production branch. Use GitHub's pull request checks and protection for that branch, including dismissing prior approvals on a new push where available.
4. In the Desk, wait for **Preview ready** or select **Check preview status**. The Desk checks the Vercel project, branch and commit before linking the preview. A new ready commit queues an owner notification through the Desk's configured email and push delivery. Test that preview, approve the displayed commit, then review and merge the pull request in GitHub. The website's Vercel Git integration handles the release from the Production branch.

The initial scan is a limited review of public responses. Use the repository's normal validation for application behaviour, dependencies and changes to the client portal.

## Manage Studio Desk migrations

### Isolated staging

Use the `Studio-Desk-Staging` Supabase project in London with the `studio-desk-staging` Vercel project. Keep the staging `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SECRET_KEY` in that Vercel project. Mark keys Sensitive and scope them to the staging project's deployment environments. The Vercel project's build root is `web` with Node 24. To deploy a snapshot with the CLI, link the repository checkout to the staging project and run `vercel deploy --prod --local-config web/vercel.staging.json` from the repository root. The `--prod` target here belongs to the isolated staging project.

The staging configuration omits scheduled jobs and is suitable for testing with synthetic data. Set a staging-only `CRON_SECRET` in Vercel when testing a worker invocation. Use test accounts and integration credentials for any staging tests that need email or model calls. Keep the live website enquiry bridge and client data out of staging. Disable public sign-up and configure the email OTP template and a named test user before testing staff sign-in.

Run the pinned CLI from `web/`. It writes new numbered files into `supabase/migrations/`. The source website bridge in `integrations/` has its own database and stays outside this migration stream.

```sh
npx --yes supabase@3.5.0 migration new describe_change
npm run db:check
npx --yes supabase@3.5.0 start
npx --yes supabase@3.5.0 db reset
```

The reset command rebuilds the local Supabase database and applies every numbered migration. Use it only with disposable local data. CI applies the migrations from scratch in PGlite and runs the row-policy and worker tests.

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

## Projects and the Project Supervisor

Create a project in Studio Desk or start it from an enquiry. The project form carries over the enquiry reference and lets staff review the client name, company and brief before saving. Studio Desk owns project records in its own Supabase project.

Meredith can review a brief when the model is configured. Proposed facts carry a passage from the source brief and stay in review until a staff member applies them. The review adds missing facts and preserves existing values. The Project Supervisor panel asks John for the gaps, and his answers update the relevant fields. The Projects overview shows rooms, the seven design stages, progress, key facts, team, final sign-off and recent activity.

After emailing an AutoCAD drawing to the client, open **Drawing issues** on the project and record the drawing reference or DWG filename, revision and date emailed. Add the subject to help the team find the message in Sent mail. The register shows recent issues first. Owners can mark a mistaken entry as recorded in error and staff can then record the corrected revision. The register is available to MFA-verified Desk staff and is excluded from public project links.

Use **Decisions and changes** to record a design decision or scope change, optionally with a deadline, cost and programme impact, and a link to an issued drawing. Staff can edit open decisions. Owners record an outcome with its date and evidence. **Projects → Open decisions** surfaces blockers across the studio. See the [project operations plan](docs/project-workflow.md) for the follow-on procurement, finance, client pack and Michael workflows.

The sign-off panel tracks requests internally. It opens for eligible projects once the recorded open snag count is zero. The owner records the client's approval evidence and completes the project.

## Email, brief intake and AI

| Connection | Setup |
| --- | --- |
| **Email intake** | Give Resend a separate receiving address, and forward only the mail you want the studio to process. Configure an `email.received` webhook to `/api/mail/inbound`, its signing secret, the exact receiving address, and a server key that can retrieve received mail. Plain text becomes a review item. Forwarding rules and mailbox access remain in your mail provider. |
| **Approved email** | Verify the sender in Resend. Configure a sending-only key and `STUDIO_FROM_ADDRESS`. An MFA-verified owner enters or edits the exact email, confirms it, and queues it. The worker reads that immutable approval and uses a stable provider idempotency key. If the outcome is uncertain past the retry window, check Resend before sending again. |
| **eDesign brief intake** | The source website can POST approved brief summaries to `/api/brief`. Set matching `STUDIO_BRIEF_WEBHOOK_SECRET` values in the two services, and follow the event contract below. Both brief and email intake await staff review before entering the AI queue. |
| **Model** | Set `ANTHROPIC_API_KEY` and an available `ANTHROPIC_MODEL`. Queued tasks send the task title, service lane and supplied brief text to the model. The agents produce text for review. Staff can move tasks to manual review from Today. |
| **Owner notifications** | Set one internal recipient in `STUDIO_OWNER_NOTIFICATION_EMAIL` and use the existing verified Resend sender. Optionally set `STUDIO_DESK_URL` to the HTTPS desk address. Notices contain only generic action text or counts. Alerts are deduplicated per task or email. The digest runs once per day at 8 am Europe/London. |
| **Scheduler** | Set `CRON_SECRET` with at least 32 random characters. Vercel calls `/api/cron` every five minutes in production. A staging run can call the endpoint with `Authorization: Bearer <staging cron secret>`. Jobs are leased, checked against their lease token, and retried within bounded limits. Check the Vercel run logs if queue items are delayed. |

Integrations shows the latest worker run, the most recent error category and client emails sent since midnight in London. After three consecutive failed runs the worker queues one alert for the configured owner. A successful run resets the streak. Set an uptime monitor on `/api/health` to cover a stopped scheduler or unavailable database or mail provider. This endpoint returns `200` for a healthy worker and `503` when its status is failing, unavailable or overdue by more than 15 minutes. A run stuck for over two minutes also returns `503`.

The studio's model budget defaults to 100,000 tokens per London calendar month. Set `STUDIO_MONTHLY_TOKEN_CAP` to change it. A draft reserves capacity before calling the model and records actual usage when the provider reports it. Uncertain calls retain their reservation until the month rolls over. Review and email continue if automated drafting is paused by the budget.

To enable owner push, generate a VAPID key pair with `npx --no-install web-push generate-vapid-keys` and set `STUDIO_VAPID_PUBLIC_KEY`, `STUDIO_VAPID_PRIVATE_KEY` and a `mailto:` contact in `STUDIO_VAPID_SUBJECT` in Vercel. Open Integrations on each device and opt in. On iOS and iPadOS, install Studio Desk from the browser's Share menu with Add to Home Screen before opting in. The service worker serves notifications and keeps private workspace content out of offline caches.

### Brief event contract

POST a JSON object with `eventId` (stable per brief submission), `reference` (Own. enquiry or related work reference), `title`, and `summary`. Optional `reviewBy` is a UK calendar date in `YYYY-MM-DD` format. Sign the exact body bytes with HMAC-SHA256 over `<unix-seconds>.<body>`, and send the lowercase hex signature as `X-Own-Signature` and the timestamp as `X-Own-Timestamp`. A successful or duplicate submission returns `204`. Reuse the event ID and sign again on transport retries. The signed request expires after five minutes.

The website server can include `attachments` in the signed JSON, with `{ "name", "mediaType", "base64" }` for each file. Use the same signing secret on the website server and Desk. Desk accepts up to five files totalling 3 MiB per email or brief. Supported formats are PDF, DOCX, PNG, JPEG and WebP. Unsupported attachments in email are skipped with a note on the task. The brief endpoint returns `415` for unsupported file content and `413` for oversized briefs.

Attachments are stored in the private Desk bucket and available for download to members who can open the task. After staff request a draft, the worker can use bounded text excerpts from DOCX and the first eight pages of a PDF. Scanned PDFs and photos remain available for manual review. Attached files expire after 90 days. The scheduled worker removes expired files, unfinished uploads after a day, and files from deleted tasks. Keep originals in the studio's source systems if they are needed for longer.

## Verify before connecting studio data

The owner can export tasks, approvals and history from Integrations, or delete a finished task and its stored email content from Today. The studio's default is to review completed email threads for deletion after 90 days. Keep records that remain needed for active work, bookkeeping or a documented hold. Owner review controls email removal. The deletion event remains in history without the email content.

- Create test owner, staff and customer identities. Verify an unauthorised identity fails to open Today or read task rows. Verify a staff account cannot access Finance or queue email, and that a disabled member loses access.
- Try a sample brief, a sample email and a verified test recipient. Confirm each intake event yields one task and only the owner's approved message is eligible to send.
- Confirm the source reader sees only the enquiry view and the staff account sees no credentials. Keep card information in the source systems. Review client-data processing with your providers before using real inputs.

The automated SQL tests exercise row policies, lease recovery, approval permissions and the source reader in local Postgres via PGlite. The fixture preview covers navigation and review layout with synthetic data.
