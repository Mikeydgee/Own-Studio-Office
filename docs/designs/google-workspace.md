# Google Workspace through the app's own Google sign-in

Status: decided, 2026-12-09. Owner decisions G1 to G9 taken in conversation. Build order step 1
(Claude end to end) is built, with the `release.yml` change; the build also gives events a Google
Meet link and holds calendar guests outside the business to the member's email Sending choice
(`src/shared/google.ts`). Steps 3 to 5, Share a file with the office and the Gmail mailbox InfoTip
are not built yet (TODOS.md, Google Workspace).
Related: `multi-mailbox.md` (MB-0, MB-1, MB-7), `claude-connectors.md`, `github-connector-modes.md`,
`engine-neutral-background-checks.md`.

## Problem

An owner connected their Gmail with the app's mailbox connection and expected the office to
see their Google Calendar too. It can't: the mailbox signs in with a Google app password over
IMAP and SMTP (`src/shared/mailboxes.ts`, `src/main/mail.ts`), and Google only lets an app
password into mail. Calendar, Drive, Docs, Sheets and Contacts need an OAuth sign-in.

Today the only path to those is Claude's own connectors on claude.ai. Two problems, from the owner:

1. **Wrong account.** A Claude connector is tied to the Google account linked to the owner's
   Claude login. A business that wants its office calendar or a shared Drive on another Google
   account can't have it.
2. **One engine only.** Claude connectors exist only inside Claude Code sessions. Members that
   run on Codex or Gemini (`src/shared/agentProvider.ts`) get nothing, so building more of the
   product on Claude connectors makes other engines harder to support.

`src/shared/integrations.ts:419` has always left Google out because the app had no OAuth.

## Decisions

| ID | Decision | Answer |
|---|---|---|
| G1 | Full Google Workspace is app-built, not claude.ai. | Owner, 2026-12-09. Narrows `prefer-claude-connectors` (2026-11-21) for Google, as GitHub was narrowed (D10, 2026-11-23). |
| G2 | Each business registering its own Google Cloud app is ruled out as too much setup. | Owner, 2026-12-09: "too much so lets take that out". |
| G3 | One Google app, owned by the project, ships in official builds. Reverses MB-0 ("no central OAuth app", 2026-09-26) **for Google only**. Microsoft stays under MB-0 until the owner says otherwise. | Follows from G2; owner confirmed the direction when choosing it. |
| G4 | The Google key never goes in the repo. CI adds it to official builds from GitHub secrets. Forks build without it and show Google as unavailable. No field in Settings to bring your own key. | Owner asked how secrets stay out of an open source repo and how forks behave; this was the answer given. |
| G5 | First slice: Calendar plus Drive limited to files the app creates or the owner picks (`drive.file`). | Owner, 2026-12-09: "Yes, take them all" (the recommendation). |
| G6 | Gmail stays on the app password IMAP connection. No Gmail OAuth scope that reads mail. | Owner, 2026-12-09: "Yes, take them all" (the recommendation). Reading Gmail is a restricted scope, which needs a paid yearly outside security assessment. |
| G7 | Google tools reach Codex and Gemini members too, which means app tool servers attach to every engine, not only Claude. | Owner, 2026-12-09: "Yes, take them all" (the recommendation). It is the reason for G1. |
| G8 | Grant levels per member per Google service: Off, Read only, Can change. | Owner, 2026-12-09: "Yes, take them all" (the recommendation). Matches QuickBooks and integrations. |
| G9 | Claude's own Google connectors stay listed in Claude connectors, unchanged. | Owner, 2026-12-09: "Yes, take them all" (the recommendation). Per `never-filter-connector-choices`. |

## The design

```
 OWNER: Settings > Connections > Google              GOOGLE (accounts.google.com, APIs)
   "Sign in with Google" ----(system browser)----------> consent screen "Don't Be Michael"
          ^                                                     |
          |  127.0.0.1:<random port>/callback?code&state  <-----+   (PKCE, loopback)
          |
 MAIN PROCESS
   googleAuth.ts    code -> tokens; refresh token -> secret store (safeStorage),
                    tagged with account, client id fingerprint, granted scopes
   googleTokens     access token in memory only; one refresh at a time per account;
                    invalid_grant -> account "needs attention" (MB-7 pattern)
   integrationBroker  POST /google/<tool>  (agent's broker token -> agentId)
                      -> googleAccess(cfg, agentId, account, service, op): allow | refuse
                      -> Google API with the access token; answer screened for injection
          ^
          | MD_BROKER_URL + MD_BROKER_TOKEN (fresh per spawn, as md-mail)
 MEMBER (Claude Code, Codex or Gemini)
   md-google MCP server (resources/md-google-mcp.cjs): calendar_*, drive_*, ...
   never sees a Google token; its shell sandbox and Research rule are unchanged
```

### 1. The Google app (owner setup, once)

- A Google Cloud project owned by the project, like the Apple signing account
  (`mac-signing-account`). OAuth client type **Desktop app**.
- Consent screen: app name "Don't Be Michael", logo, support email, home page, privacy policy
  and terms on dontbemichael.com (the separate website repo; that push is a production deploy).
  Domain proven in Google Search Console. Audience **External**: an Internal app only serves
  one Workspace organization, which is G2's ruled out case.
- Publish to **In production** from the start, even before verification. In Testing, every
  sign-in expires after 7 days; in production it doesn't. Until verified, owners see Google's
  "unverified app" screen and the project has a lifetime cap of 100 users. Fine for us and
  early offices.
- Verification for the sensitive scopes (Calendar, Docs, Sheets, Contacts): written reasons per
  scope, a demo video of each scope in use, the privacy policy. No fee, no outside assessment.
- Privacy policy must meet Google's user data policy: data stays on the owner's computer, goes
  only to Google and to the AI engine the owner picked for the member doing the work
  (Anthropic, OpenAI or Google), never to us, and is never used to train models.

### 2. Keeping the key out of the repo (G4)

Google treats a desktop app's client ID and "client secret" as public: anyone can read them out
of a shipped app. Security rests on PKCE and the loopback return, not on the secret. Even so,
neither goes in the repo:

- GitHub secrets `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, passed to `npm run build` in
  `release.yml` and set as build-time constants in `electron.vite.config.ts`, exactly as
  `FAILURE_REPORT_KEY` becomes `__REPORT_KEY__` today. The release workflow is an owner-only
  file: the owner makes or approves that change.
- Release secrets only reach tag builds on the owner's repo. Fork pull requests never get them,
  and no workflow may ever hand secrets to outside code (`force-pushed-contributor-prs-are-untrusted`).
- If the key is misused (someone copies it into their own build), we issue a new secret in
  Google Cloud and ship a release. A copied key exposes no user: Google only returns a sign-in
  to the computer that started it.

### 3. Forks, source builds and development

- **No key in the build:** everything else runs. The Google row says Google sign-in isn't in
  this build, with an InfoTip: "Official downloads include Google sign-in." No errors, no blank row.
- **A developer who wants Google:** their own Google Cloud project, in Testing, with themselves as
  a test user; the two values in a git-ignored `.env` or the shell when running `npm run dev`
  or building. Testing mode limits apply to them, not to us.
- **The owner's own dev office:** the same `.env` route.
- **Switching builds:** a sign-in made with one key can't be refreshed with another. Each stored
  sign-in records a fingerprint of the key that made it. A mismatch shows the account as
  "Sign in again", never Google's raw `invalid_client`.

### 4. Sign-in (`src/main/googleAuth.ts`, new)

- RFC 8252 installed app flow: open the system browser, never an Electron window (Google blocks
  embedded sign-in, and the owner should see their real browser and saved Google session).
- Listener on `127.0.0.1` at a random port, one request only, closed after it or after 5 minutes.
  `state` checked; PKCE S256; `access_type=offline`, `prompt=consent` on first sign-in so a
  refresh token comes back.
- **Granular consent:** Google lets the owner untick single scopes. The app reads the scopes
  actually granted and shows a service as off when its scope wasn't given, with "Allow in Google"
  to ask again for just that scope (incremental authorization). Never assume all were granted.
- Several Google accounts per office, each its own row, none tied to the Claude login.
- Remove an account: revoke at Google, then delete the secret. Revoke failing offline still
  deletes locally and says so.

### 5. Tokens

- Refresh token in the existing secret store (`src/main/integrations.ts`, safeStorage; refuses
  to store when OS encryption is missing). Never in config, logs, backups or problem reports.
- Access token in memory only, refreshed shortly before expiry; one refresh in flight per account
  so parallel member calls don't race.
- `invalid_grant` (revoked, password change, six months unused, Workspace admin block): the
  account shows "needs attention" in Settings and Ask me gets one card per breakage, cleared
  when a call works again (MB-7). Members get a plain refusal naming the account.
- Problem reports: fixed words only (`google: refresh refused`, `google: scope missing`), never
  account names or paths (`improve-telemetry-when-diagnosis-is-hard`).

### 6. Member tools (`md-google`, new MCP server)

Same shape as `md-mail`: a bundled script started by the member's engine, holding only the
member's broker token, calling `POST /google/<tool>` on the loopback broker
(`src/main/integrationBroker.ts`, new `google` route like `mail`, `git`, `whatsapp`).

First slice (G5):

| Tool | Scope | Level |
|---|---|---|
| `calendar_list_calendars`, `calendar_list_events`, `calendar_get_event`, `calendar_free_busy` | Calendar | Read only |
| `calendar_create_event`, `calendar_update_event`, `calendar_delete_event`, `calendar_respond` | Calendar | Can change |
| `drive_list_files`, `drive_read_file` (files the app made or the owner picked) | `drive.file` | Read only |
| `drive_create_file`, `drive_update_file` | `drive.file` | Can change |

Later slices, each its own scope request: Docs and Sheets (sensitive), Contacts (sensitive),
Gmail send through Google (`gmail.send` is sensitive, not restricted; only worth it if SMTP
proves weak). Full Drive and any Gmail reading scope are restricted and stay out (G6).

`drive.file` needs a file picker for the owner to share existing files: Google's Picker runs in
a browser page, so the first slice covers files the office creates and files the owner opens
from a "Share a file with the office" button; a full picker can come later.

### 7. Grants, checked in the broker (G7, G8)

- `agentCapabilities[id].google = { [accountId]: { calendar?: 'read' | 'change', drive?: ... } }`.
  New hires start with all of it off (`new-hires-start-restricted`).
- `googleAccess(cfg, agentId, accountId, service, op)` in `src/shared/google.ts`, a pure
  function like `mailAccess` (`src/shared/mailboxes.ts:354`). Fails closed: an unknown tool,
  account or op is refused. Read on every call, so a change applies at once.
- The check lives in the broker, not in Claude's PreToolUse hook, so it holds for every engine
  and on Windows, which has no shell sandbox.
- Answers carrying outside text (event descriptions, invite notes, file text) go through the
  existing injection screening; high confidence flags go to Michael via `integrationFlagged`
  (`injection-screening-flags-to-michael`).

### 8. Engines other than Claude (G7)

Today app tool servers attach only to Claude members: `src/main/index.ts:4174` gates the
`--mcp-config` file on `claudeProvider`. Codex and Gemini members get no `md-mail`, `md-git`
or `md-whatsapp` either. This design needs that gate lifted:

- Codex: write the same servers into the member's isolated `CODEX_HOME` config
  (`mcp_servers` in `config.toml`), fresh broker token per spawn, removed at teardown.
- Gemini: the member's own settings file (`mcpServers`).
- Fixing it here gives mail, GitHub and WhatsApp to those engines at the same time.

### 9. Settings and Capabilities

Connections gets a Google section, folded until used (`settings-setup-steps-fold`):

- One button, "Sign in with Google". After sign-in: one row per account, showing its address and
  which services it allowed, with "Allow in Google" for a missing one and Remove.
- No explanations on screen; short InfoTips only (`less-verbose-ui`).
- Each member's Capabilities lists each Google account and service with Off, Read only,
  Can change.
- Claude's Google connectors keep their own rows in Claude connectors (G9). Both can exist; the
  Google section is the one that works for every engine and any account.
- The mailbox screen gets one InfoTip on a Gmail address: calendar and files are under Google.
  This is the confusion that started this design.

### 10. Workspace admin limits

A Workspace admin can block apps the organization hasn't trusted. Then sign-in fails with
`admin_policy_enforced`; the app says the account's admin must allow Don't Be Michael, with its
client ID copyable, and links Google's admin help. Nothing else to build.

## Failure modes

| Where | What fails | Handling | Owner sees |
|---|---|---|---|
| Sign-in | browser closed, 5 minutes pass | listener closes | button back, no error |
| Sign-in | `state` mismatch or second request | refused, listener closes | "Sign in didn't finish. Try again." |
| Sign-in | scope unticked | service off for that account | "Allow in Google" on the row |
| Sign-in | admin block | no token stored | the admin message in section 10 |
| Refresh | `invalid_grant` | account needs attention, card | Settings row and one Ask me card |
| Refresh | network down | call refused, no state change | member reports it; no card |
| Build | no key | Google unavailable | InfoTip only |
| Build switch | key fingerprint differs | account needs sign in again | "Sign in again" |
| Call | grant off or unknown tool | refused in broker | member says it lacks access |
| Call | Google 429 or 5xx | one retry with backoff, then plain refusal | nothing unless it repeats |
| Secret store | OS encryption missing | sign-in refused before Google | existing secret store message |

## Behavior changes (agents and orchestration)

| Who | Rule today | Proposed | What the owner sees |
|---|---|---|---|
| Members granted Google | No calendar or file tools unless the owner's Claude login has a Claude connector, Claude engine only | `md-google` tools for the granted accounts and services, any engine | New rows in Capabilities |
| Codex and Gemini members | No app tool servers at all | Mail, GitHub, WhatsApp and Google tools as granted | Grants now work for them |
| Michael | Routes calendar work to whoever holds the Claude Calendar connector | Same routing, reading Google grants too; scheduling still his (`schedule-changes-need-owner-approval`) | No change |
| Job text | Unchanged | Pack cards that mention a calendar say "the office calendar", naming no member or account | No change |

## Tests

- Unit: `googleAccess` table (levels, unknown ops, fail closed); scope parsing with partial
  grants; key fingerprint mismatch; token single-flight refresh; redaction in problem reports.
- Integration: a fake Google server (auth, token, Calendar and Drive routes) driven through the
  real broker, like the mail tests' local servers. CI never needs a real key.
- Loopback listener: wrong `state`, two requests, timeout, non-loopback address.
- Spawn config: Claude, Codex and Gemini members each get `md-google` only when granted; token
  file removed at teardown.
- Electron: Settings Google section with no key, signed out, signed in, needs attention.

## Build order

Owner, 2026-12-09: "make it working for claude first end to end". Codex and Gemini come after.

1. **Claude end to end** behind `SHOW_GOOGLE`: sign-in and tokens (sections 4, 5), Calendar and
   `drive.file` tools with grants checked in the broker and in Claude's PreToolUse hook
   (sections 6, 7), Settings and Capabilities (section 9). Tested against a fake Google server.
2. **Owner tasks in parallel:** Google Cloud project, consent screen, privacy policy and terms on
   the website, domain proof, the two GitHub secrets and the `release.yml` change. Until then a
   local `.env` key lets the owner try it in the dev office.
3. **Engines** (section 8): app tool servers for Codex and Gemini, which brings mail, GitHub,
   WhatsApp and Google to them together.
4. Submit for verification with Calendar and Drive in the demo video.
5. Later slices: Docs, Sheets, Contacts.

## Owner tasks

- [ ] Create the Google Cloud project and a Desktop OAuth client.
- [ ] Consent screen: name, logo, support email, External, publish to production.
- [ ] Website: privacy policy and terms pages meeting Google's user data policy; prove the domain.
- [ ] Add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` as repository secrets; make or approve
      the `release.yml` change that passes them to the build.
- [ ] Record the verification video once Calendar and Drive work.

## Sources

- [OAuth 2.0 for iOS and desktop apps](https://developers.google.com/identity/protocols/oauth2/native-app)
- [OAuth 2.0 scopes for Google APIs](https://developers.google.com/identity/protocols/oauth2/scopes)
- [OAuth API verification FAQs](https://support.google.com/cloud/answer/9110914) (restricted scopes are Gmail, Drive and Fit)
- [Choose Google Drive API scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) (`drive.file` non-sensitive)
- [Choose Gmail API scopes](https://developers.google.com/workspace/gmail/api/auth/scopes) (`gmail.send` sensitive)
- [Manage app audience](https://support.google.com/cloud/answer/15549945) (Testing: 7 day sign-ins, 100 test users)
- [Unverified apps](https://support.google.com/cloud/answer/7454865) (100 user lifetime cap)
- [Control which apps access Google Workspace data](https://support.google.com/a/answer/7281227)

Check each scope's tier against Google's scope page when building: some pages above are older.
