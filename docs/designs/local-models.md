# Local models for chosen team members (issue #237)

Status: Draft, 2026-12-09. Two adversarial passes (DeepSeek V4 Pro) folded in; not owner reviewed. Not built.
Asked by: rumplin on issue #237 (LM Studio, unsloth or llama-server; Qwen3.8 or Qwen4; on
the same machine or one on the network; no login or a token).
Answered on the issue (rumplin, 2026-12-09): LM Studio, unsloth and llama-server all serve `/v1/messages`, so their setup needs no translator.

## Problem

Every member runs on Claude. An owner with a capable model on their own hardware still pays
Claude for simple work that model could do, and a very small business may want the whole
team on it. Today there is no way to point a member anywhere but Anthropic: the app even
drops an inherited `ANTHROPIC_BASE_URL`, on purpose, because it used to leak a host
session's connection into the team (`src/main/inheritedEnv.ts`).

## Owner direction (2026-12-09, binding)

| ID | Direction |
|---|---|
| OD1 | Plan it per member. The owner picks a local model for the members they choose; everyone else stays on Claude. |
| OD2 | Members keep running inside Claude Code with only the model swapped. Hooks, folder isolation and "only Research uses the internet" stay as they are. |
| OD3 | Start with simple work. |
| OD4 | Model choice is the owner's, never automatic (standing rule, `model-choice-from-performance-not-setup`). |

## What already exists

- **Engine per member.** `src/shared/agentProvider.ts`: a member's engine is a provider
  preset; `BUILD_ENGINES` is `['claude']`, so Claude Code is the only engine offered. Codex and
  Gemini stay wired but hidden. This design adds no engine: a local member is still
  `provider: 'claude'`.
- **Model per member.** The member page's folded Engine section
  (`src/renderer/src/components/EditAgentModal.tsx`, Provider and Model rows) and the Floor
  tab's per member picker (`src/renderer/src/components/CommandCenterPanel.tsx`,
  `restartWithModel`) both save `model` and rebuild the command with `buildSpawnCommand`
  (`src/renderer/src/store/config.ts:443`), which appends `--model <id>`. The picker lists
  come from `docs/model-catalog.json`, fetched at runtime; ids are length capped there before
  they reach `--model`.
- **Research's engine is locked** to Claude Code on the member page (`researchLocked`, reason
  behind an InfoTip), because Research's walls are Claude Code's.
- **Spawn environment.** `src/main/ptyEnv.ts` `buildPtyEnv` layers: inherited env minus the
  parent session's identity, then app defaults, then per agent values (`opts.env`), which
  always win. Per agent values can add a variable but cannot remove an inherited one.
  `CLAUDE_CONFIG_KEEP` keeps `CLAUDE_CODE_OAUTH_TOKEN` and friends from the inherited layer.
  `providerAuth` keeps `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` and
  `ANTHROPIC_CUSTOM_HEADERS` for the CLI itself while `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1`
  (set for Research) removes them from every command it runs.
- **Owner's Anthropic key.** With `claudeAuth: 'apiKey'`, `claudeAuthEnv()`
  (`src/main/index.ts:1782`) reads `apikey:anthropic` from the encrypted secret store and puts
  `ANTHROPIC_API_KEY` on every Claude member at start.
- **Secret store.** `src/main/integrations.ts` `setSecret` / `getSecret`: encrypted with the
  OS keychain, written one way from the renderer to main over IPC, read main only and never
  sent back over IPC; fails closed when
  encryption is unavailable.
- **Access.** `src/shared/mailboxes.ts` `AgentCapabilities` (email, send only, QuickBooks,
  Claude connectors, integrations, GitHub, WhatsApp) and `src/shared/agentAccess.ts`
  (`agentAccessSummary` for the profile's Uses row, `accessLine` for Michael's roster). The
  Access tab is `CapabilitiesTab.tsx`.
- **Cost.** `src/main/telemetry.ts` trusts Claude Code's own per request `cost_usd` and the
  `claude_code.cost.usage` metric over the loopback OTLP collector. `src/main/pricing.ts` is
  the offline fallback and prices an unknown model id as Sonnet 4 (`DEFAULT_PRICE`).
  `src/shared/claudePlan.ts` turns the office's pay per use dollars into its share of the plan
  price.
- **Background checks** (`runHiddenModel`, `docs/designs/engine-neutral-background-checks.md`)
  follow Michael's engine and model (`godProvider`, `godModel`), not any member's.

## The design

```
 OWNER, member page, Engine
   Model: [Local model]  Address [http://127.0.0.1:1234]  Model [qwen3.8]  Token [....]  (status dot)
            |                         |                                         |
            v                         v                                         v
 CONFIG localModels.members[id] = { server, model }     localModels.servers[] = { id, address }
                                                        secret store: localmodel:<server id>
            |
 SPAWN (main, index.ts, where claudeAuthEnv is applied today)
   1. probe the server (one tiny /v1/messages call)     fail -> do not start, see "When the server is down"
   2. env for this member only:
        ANTHROPIC_BASE_URL        = address
        ANTHROPIC_AUTH_TOKEN      = token, or a fixed placeholder when the server has none
        ANTHROPIC_DEFAULT_OPUS_MODEL / _SONNET_MODEL / _HAIKU_MODEL,
        CLAUDE_CODE_SUBAGENT_MODEL = model          (every internal call goes to the same model)
        CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS = 1   (no beta headers a local server rejects)
        API_TIMEOUT_MS            = longer than the Anthropic default
        CLAUDE_CODE_SUBPROCESS_ENV_SCRUB = 1         (commands it runs never see the token)
      removed for this member: ANTHROPIC_API_KEY, CLAUDE_CODE_OAUTH_TOKEN, ANTHROPIC_CUSTOM_HEADERS
   3. command: claude --model <model> ... (hooks, --settings, sandbox, MCP servers unchanged)
            |
            v
 CLAUDE CODE (same hooks, same folder, same sandbox) ---- Messages API ----> LOCAL SERVER
```

### Pointing a member at a server

A local member is a Claude Code member with three values:

1. **Address**: the base URL of an Anthropic Messages compatible server
   (`http://127.0.0.1:1234`, `http://192.168.1.20:8080`). Claude Code appends `/v1/messages`.
   Validated in the renderer and again in main with `new URL(...)`: `http` or `https`, a
   host, an optional port, `username` and `password` both empty (percent encoded ones too;
   `URL_PASSWORD_RE` alone misses `http://user@host`), path empty or `/` (stored without the
   trailing slash, so `/v1/messages` is never doubled), no query string or fragment.
2. **Model**: the name the server knows the model by. When the server answers
   `GET /v1/models` (LM Studio and llama-server both do), the field is a list of what it
   serves; otherwise free text. Same length cap and character rules as catalog ids, so it is
   safe on the `--model` flag. The model catalog is not touched: local models are the owner's,
   not ours to list.
3. **Token** (optional): kept in the secret store under `localmodel:<server id>`, written once
   from the renderer and read main only at spawn, exactly like `apikey:anthropic`. The field
   never shows it again; it shows that one is saved, with a Remove control.

Servers are kept once per address (`localModels.servers`), so five members on one LM Studio
share one token and one status. The member page picks a saved address or adds a new one; there
is no separate Settings screen in the first cut.

**Auth isolation, the part that must not go wrong.** A local member must never send the
owner's Claude sign in or Anthropic key to the local server. Claude Code prefers
`ANTHROPIC_AUTH_TOKEN` over an API key and over the account login, so the member always gets
one (the owner's token, or a fixed placeholder such as `local` when the server has no login).
Removed from its environment, from every layer:
- every inherited `ANTHROPIC_*` variable (`ANTHROPIC_API_KEY`, `ANTHROPIC_CUSTOM_HEADERS`,
  any Bedrock or Vertex base URL) before ours are added;
- `CLAUDE_CODE_OAUTH_TOKEN`;
- the backend switches `CLAUDE_CODE_USE_BEDROCK` and `CLAUDE_CODE_USE_VERTEX`, which
  `CLAUDE_CONFIG_KEEP` keeps today, and with them the cloud credentials `providerAuth`
  exempts from the scrub when a switch is set (`AWS_*`, `GOOGLE_APPLICATION_CREDENTIALS`,
  `CLOUDSDK_*`). Left in, a switch would send the member to Bedrock or Vertex instead of the
  local server, and the scrub would leave those credentials in every command it runs
  (`src/main/ptyEnv.ts:39`, `:60`, `:84`).

`buildPtyEnv` gains a per agent removal list for this, applied after all layers, because
layer 3 can only add today. `claudeAuthEnv()` is skipped for a local member.

The member keeps the business's Claude folder (`CLAUDE_CONFIG_DIR`), where Claude Code keeps
its sign in, conversations and project trust. That is safe only if Claude Code never sends the
account login once `ANTHROPIC_AUTH_TOKEN` is set. Live probe L2 checks this with a real signed
in Claude folder and keychain, not only environment variables. If it fails, the fallback is a
folder of the member's own, one per local member and kept across restarts so resume works:
both `CLAUDE_CONFIG_DIR` and `CLAUDE_SECURESTORAGE_CONFIG_DIR` point at it, so neither the
settings nor the sign in lookup can reach the business's Claude folder. It borrows the setup
of `isolatedConfigDir` in `hiddenClaude.ts` (first run and trust answered, bypass warning off)
but not that helper as is: the helper points `CLAUDE_SECURESTORAGE_CONFIG_DIR` at the business
Claude folder on purpose (`src/main/hiddenClaude.ts:219`), so checks keep the owner's sign in,
which is exactly what a local member must not have. The transcript reader (`transcript.ts`) is
taught to find that member's conversations there.

**Everything Claude Code calls goes to the same model.** Claude Code makes side calls of its
own: compaction, titles, WebFetch summaries, subagents. Left alone they ask for a Haiku or
Sonnet id the local server does not have, and fail. Setting every model alias variable to the
member's model keeps all of them on the server the owner chose; none goes to Anthropic.

**Format.** Claude Code speaks only the Anthropic Messages format, with streaming and tool
use. llama-server and LM Studio have shipped an Anthropic compatible endpoint in recent
versions; unsloth serves through those or through an OpenAI only server. The probe tells the
owner which case they are in (see Q2 for servers that only speak the OpenAI format).

### Which members may use it

| Member | Local model allowed | Why |
|---|---|---|
| Any team member the owner picks | Yes | OD1. |
| Research | No, locked | Only Research uses the internet, and its walls are Claude Code plus Claude's own web tools. The Engine section already locks its engine; the Model row locks to Claude models the same way, reason behind the InfoTip. Main refuses a saved local setting for Research at spawn as well, so a hand edited config cannot do it. |
| Michael | No, first cut | Michael orchestrates every card and routes every request; a weaker model there degrades the whole office. Background checks follow his engine, so they stay on Claude too. See Q1. |
| Background checks (`runHiddenModel`) | No | They follow Michael's engine. The injection screen, overlap advice and work style merges stay on Claude. |
| A session a local member starts (subagents) | Same model | `CLAUDE_CODE_SUBAGENT_MODEL`, above. |

### How the owner sets it (member page, Engine)

Less verbose UI: fields only, explanations behind an InfoTip.

- The folded Engine line reads `Claude Code, Local: qwen3.8`.
- Opened, the Model select gets a last row, **Local model**. Picking it shows three fields
  under it, nothing else:
  - **Address** (select of saved addresses plus "New address", or a text field when none is
    saved) with a status dot beside it: green reached, red not reached, grey not checked.
  - **Model** (list from the server, or text).
  - **Token** (password field, placeholder "None").
- InfoTips (draft copy, no dashes):
  - Address: "A server on this computer or your network that speaks the Anthropic Messages
    format, such as LM Studio or llama-server. The member keeps its folder, hooks and rules."
  - Status dot, red: the reason in plain words ("Nothing answered at this address", "The
    server answered but has no model named qwen3.8", "The server does not speak the Anthropic
    Messages format", "The server asked for a token").
  - Token: "Only if your server asks for one. Kept encrypted on this computer."
- An address that is neither this computer nor a private network, or plain `http` to another
  machine, shows the amber dot and, on Save, one confirm dialog (see "Risk").
- Save probes first. A failed probe still saves (the owner may be setting up the server next),
  but the dot stays red and the member does not start until it answers.
- Floor tab picker (`CommandCenterPanel.tsx`): a member already on a local model shows
  `Local: <model>`; choosing "Local model" there opens the member page at Engine, so the three
  fields live in one place.
- Research's Model row is read only text, like its Provider row today.

### A local member is not on the Claude plan

Today every `provider: 'claude'` member counts as on the Claude plan (`onClaudePlan`,
`src/main/index.ts:2657`). Left as is, a local member breaks the office in four places, so
one predicate, `isLocalMember(agentId)`, is checked in each:

- **Office stop.** A `StopFailure` from a local server (its 401 reads as a sign in failure,
  its 429 as a limit) goes through `onPlanSignal` (`src/main/hooks.ts:575`) and would stop the
  whole office. `onPlanSignal` returns at once for a member not on the plan
  (`src/main/index.ts:2630`), so the local branch is handled before that return: a local
  member's `limit` signal goes to the waiting state below, its `prompt` and `turn` signals
  feed only its own status, and none of them touches `officeBreak` or Pulse's plan meter.
- **Held by a stop.** `heldByBreak` (`src/shared/officeBreak.ts:51`) holds every Claude
  member during an office stop. It takes only a provider today, so it gains a `local` input,
  and both callers pass it: queued delivery in the renderer
  (`src/renderer/src/hooks/useHive.ts:1080`, so the renderer's agent record carries the local
  flag) and the inbox wake beat in main (`src/main/index.ts:7547`). A local member does not
  use the plan, so it keeps working (B11).
- **Error storm.** `countsTowardErrorStorm(view, onClaudePlan)` (`officeBreak.ts:60`) gains
  a `waiting` input. A local member's errors count as its own while its server answers (a
  loop on a healthy server still trips the breaker); they are not counted only while that
  member is in the waiting state, because then they are the outage.
- **Claude sign in.** A signed out Claude account or a missing Anthropic key blocks every
  Claude start (`signedOutStart`, `src/main/index.ts:3614`), and a sign in change restarts
  every running Claude member (`runningClaudePtys`, `:6254`). Neither applies to a local
  member: it still needs the `claude` program, not the owner's sign in.

### When the server is down

No automatic switch to Claude, ever (OD4). The member waits.

- **At start.** The probe fails, so no terminal is started. The spawn result
  (`src/preload/index.ts:592`, today `{ ok, error, ... }`) gains a `waiting` field with its
  reason, and all three callers check it before `ok`: restore
  (`useRestoreTeam.ts:147`), add (`AddAgentModal.tsx:657`) and restart
  (`CommandCenterPanel.tsx:431`) keep the member on the floor with "Waiting for its local
  model" instead of recording a failed start or throwing. Mail stays in its inbox, because no
  terminal is running to deliver it to. Main reprobes with back off (30 s, 1 min, 2 min,
  capped at 10 min) and starts the member when the server answers.
- **The reprobe loop belongs to main**, one entry per member id, and it is cancelled when the
  member is archived, deleted or closed (`hive:setArchived`, `deleteTeamMember.ts`), when the
  owner switches it back to Claude or changes its address or model, on a business switch and
  on quit, beside the timers those paths already clear. Before it starts a member it reads the
  config and registry again and starts only a member that still exists, is not archived and
  still has this local setting. Several members on one server share one probe per address,
  so a server coming back starts its waiting members one after another, not all in the same
  second.
- **Not reporting.** A waiting member is not simply left out of the silent watch's beat
  (`silentBeat`, `src/main/index.ts:832`): `SilentWatch.beat` reads a missing member as one
  that left the team and tells Michael so (`src/main/silentWatch.ts:155`). Instead
  `WatchMember` gains a `waiting` flag: a waiting member opens no episode, and an episode
  already open is closed quietly, without the "left the team" message. The waiting state owns
  its status, so a server that stalls mid turn shows one waiting state, not a "not reporting"
  card as well.
- **During a turn.** Claude Code retries a refused connection on its own, then ends the turn
  with an API error. The collector already receives `api_error` log events per agent; a
  connection class error from a local member flips it to the same waiting state, and the
  reprobe loop resumes its session with one line ("Your model server was unreachable for a
  while. Carry on where you left off.") when it answers.
- **Michael** gets one inform when a local member goes to waiting, so he can hold or reroute
  its open cards, and one when it is back. He owns the cards (standing rule); the app moves
  none.
- **The owner** hears only through Michael, and only if it is not resolved: Michael tells the
  owner when a member has waited longer than a set time (Q6), because only the owner can start
  the server or change the member's model.
- **Wrong model.** The probe distinguishes "server down" from "model not loaded". The app
  never substitutes another model the server offers.

### Cost and usage

A local model has no price. The office must not show Claude spend for it, and must not count
it toward the plan share.

- **Live path.** Claude Code computes `cost_usd` from its own price table, which does not know
  a local model name (it may report zero or a default; live probe L4 settles which). The
  collector does not trust it for a local member: it records the tokens and records cost as
  zero, keyed by agent id and the model being one the office marked local.
- **Fallback path.** `pricing.ts` prices an unknown id as Sonnet 4, and
  `readAgentUsage` prices each transcript record by its model string alone
  (`src/main/transcript.ts:271`). The zero is decided by the member, not the model name (an
  owner may name a local model something Claude shaped): `transcriptFallback`
  (`src/main/telemetry.ts:501`) already has the agent id and passes "local" down, so every
  record of a local member costs zero.
- **Pulse.** `pulseModels()` (`src/main/index.ts:1057`) gains a `local` flag per member,
  carried into `MemberModelFact` (`src/main/pulse.ts:232`), so Pulse's model facts and
  `priceOf` show Local rather than looking a price up.
- **Model advice.** Pulse's cheaper and stronger model advice (`adviceFor` and `earlyWatch`,
  `src/shared/teamAdvice.ts:206`, `:256`) checks only `provider === 'claude'` and the model id.
  A local model named like a catalog id would get Claude model advice. Every model change
  advice skips a local member; the owner chose its model.
- **Plan share** (`claudePlan.ts`) falls out: zero pay per use dollars means zero share.
- **Cost cap and breaker.** A zero cost member never trips a dollar cap. The existing loop
  and idle watchdogs still apply; no new cap in the first cut.
- **What the owner sees** in Pulse and on the member's page: the cost cell reads **Local**
  instead of a dollar figure; tokens, turns and time show as for any member, so the owner can
  compare. InfoTip: "Runs on your own model server. Claude does not charge for it."

### Risk: a server on the network with no login

The model is the member's brain. Whoever answers at that address decides what the member
does next.

1. **Reading.** Everything the member sees goes to the server: its job text, house rules, the
   mail it reads, files in its folder, tool results. Over plain `http` to another machine,
   anyone on that network can read it.
2. **Steering.** A spoofed or compromised server (a look alike on the same Wi Fi, an ARP or DNS
   trick, a shared machine) can answer with tool calls. The member runs with bypass
   permissions inside its folder and holds whatever the owner granted: Can send email,
   QuickBooks changes, GitHub writes. The hooks still apply every mode, folder rule and
   approval, so the damage is bounded by the member's Access tab, but inside that bound the
   server is in charge.
3. **Free use.** Anyone who reaches an open server can use it. That is the owner's server's
   business, not the office's, but worth one line in help.
4. **Leaking our keys.** Covered by auth isolation above: the owner's Claude login and
   Anthropic key never go to the local server, and the local token never reaches the member's
   commands' environment (`CLAUDE_CODE_SUBPROCESS_ENV_SCRUB`). It is still in the environment
   of the member's long running Claude Code process (`src/main/ptyEnv.ts:120`,
   `src/main/pty.ts:690`), which a command run by the same user can read on some systems
   (`/proc/<pid>/environ` on Linux, `ps eww` on a Mac). That is the same exposure the owner's
   Anthropic key has today under `claudeAuth: 'apiKey'`, and the local token only opens the
   owner's own model server, so the first cut accepts it and says so; L9 records what a
   member's command can actually read on each system.

Proposed guard rails:

- This computer (`127.0.0.1`, `::1`, `localhost`): no prompt.
- A private network address (`10/8`, `172.16/12`, `192.168/16`, `fc00::/7`, `.local`): allowed;
  plain `http` shows the amber dot and one confirm on first save of that address: "Anyone on
  your network can read what this member works on and could answer in its place. Use this
  server?" Recorded per server, so it is asked once.
- A public address: `https` only (Q3).
- Optionally, a member on a network server without TLS gets its sending held for approval
  (Q5). Not proposed as the default, because the owner chose that member's Access on purpose.
- The address is resolved once at probe and at spawn; a name that now resolves to a public
  address is treated as a public address.

Redirects and DNS: Claude Code's own client, not our probe, makes the real calls, and it may
resolve the name again or follow a redirect. That does not widen what a bad server can do: it
already sees every request and can pass it anywhere itself. What it could break is the "public
addresses over `https` only" rule, so L2's recording server also answers with a redirect to
another host, and the result decides whether the first cut accepts names at all or only
literal addresses and `localhost`.

The Research rule holds on Mac and Linux: the member's shell keeps its empty `sandbox.network`
(`src/shared/webAccess.ts`). Only Claude Code's own model calls go to the owner typed address,
the same class of traffic as calls to Anthropic today. No member gains a way to reach any
address of its own choosing. **On Windows it does not hold for anyone yet**: Claude Code has
no sandbox there (`src/shared/webAccess.ts:14`, #187), so every member's shell can reach the
internet today. A local model makes that worse, because a bad server can steer the member
where a Claude model would have to be tricked. See Q9.

### Telemetry and privacy

Claude Code's own telemetry to Anthropic (not our OTLP collector) still runs for a local
member unless `DISABLE_TELEMETRY` and `DISABLE_ERROR_REPORTING` are set. The first cut sets
both for local members: an owner who chose a local model for a member has said that member's
work stays home. Our loopback OTLP collector must keep receiving that member's tokens, and
whether either switch also turns off the OpenTelemetry export `hive.ts` enables
(`src/main/hive.ts:1590`) is not documented, so L10 checks it. If a switch does stop the
export, the first cut keeps only the one that leaves the export running, because local
members' tokens are the only usage figure the owner gets for them.

## Behavior changes

Each is its own decision for the owner.

**B1. A member may run on a local model.**
- Rule today: every member runs on a Claude model; the app drops `ANTHROPIC_BASE_URL`.
- Proposed: the owner may set a local model on any member except Research and Michael; that
  member's Claude Code talks to the owner's server, everything else unchanged.
- Who: members the owner picks.
- Owner sees: `Local: <model>` on the member's Engine line and on the floor picker.

**B2. Research can never use a local model.**
- Rule today: Research's engine is locked to Claude Code; its model can be any Claude model.
- Proposed: its Model row also locks to Claude models; main refuses a local setting for it.
- Who: Research.
- Owner sees: Research's Model row as read only, reason behind the InfoTip.

**B3. Michael stays on Claude.**
- Rule today: Michael's engine and model are the owner's choice among Claude models.
- Proposed: no local model for Michael in the first cut, so background checks stay on Claude.
- Who: Michael and every background check.
- Owner sees: no Local model row on Michael's page. (Q1.)

**B4. A member waits when its server is down; nothing switches it to Claude.**
- Rule today: does not arise; an Anthropic outage already leaves members erroring.
- Proposed: the member is held in a waiting state, its mail stays in its inbox, the app
  reprobes and resumes it when the server answers.
- Who: local members.
- Owner sees: "Waiting for its local model" on the floor; the red dot on its page.

**B5. Michael is told when a local member goes down and comes back, and decides.**
- Rule today: no such inform.
- Proposed: one inform each way; Michael holds or reroutes the member's open cards; he tells
  the owner only after the member has waited past a set time (Q6).
- Who: Michael.
- Owner sees: a Michael message only when it is not resolved.

**B6. Michael routes simple work to local members.**
- Rule today: Michael routes by role.
- Proposed: his roster marks a local member ("runs on a local model, qwen3.8, set by the owner
  on their page, Engine") and his rules say: give a local member short, well defined work in
  its role; when a request is long, open ended or needs judgment and a Claude member can take
  it, give it to that member, or ask the owner to change the member's model. He never changes
  a model himself.
- Who: Michael; local members get less of the hard work.
- Owner sees: routing that favours Claude members for hard work; nothing new on screen.

**B7. A local member's commands get no keys or tokens.**
- Rule today: only Research has `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB`.
- Proposed: local members get it too, so their token never reaches a command they run, and the Bedrock and Vertex switches and their cloud credentials are removed for them.
- Who: local members. A local member that relied on an inherited key in a script loses it.
- Owner sees: nothing, unless a script of that member's needed an inherited key.

**B8. Claude connectors may be unavailable to a local member.**
- Rule today: connectors on the owner's Claude account are granted per member.
- Proposed: if live probe L5 shows Claude Code does not load the account's connectors when it
  signs in with a token (likely), the Access tab greys those connectors for a local member,
  never hides them (standing rule), reason behind the InfoTip; the app's own tools (mail,
  integrations, WhatsApp, local git) are unaffected.
- Who: local members with Claude connectors (QuickBooks, for example).
- Owner sees: greyed connectors on that member's Access tab.

**B9. Local work costs nothing in the office's books.**
- Rule today: every member's work is priced; unknown models are priced as Sonnet 4 offline.
- Proposed: local members' work is recorded at zero and shows as Local; it does not count
  toward the plan share.
- Who: Pulse, the member page, Michael's cost lines.
- Owner sees: Local in the cost cell, tokens as usual.

**B10. Claude Code's own telemetry to Anthropic is off for local members.**
- Rule today: Claude Code's defaults apply to every member.
- Proposed: `DISABLE_TELEMETRY` and `DISABLE_ERROR_REPORTING` for local members.
- Who: local members.
- Owner sees: nothing.

**B11. An office stop does not hold local members.**
- Rule today: when the Claude plan hits its limit, runs out of credit or loses its sign in,
  the office stops and every Claude member is held until it is resolved.
- Proposed: local members keep working through an office stop, and a local server's own
  refusals (401, 429) never stop the office; they put only that member in its waiting state.
- Who: local members, and Michael, who still runs on Claude and so is stopped while they work.
  Mail they send to Michael waits in his inbox until the stop ends.
- Owner sees: during a stop, local members still busy on the floor; a local server's problem
  shows only on that member.

## Open questions for the owner

- **Q1.** Should Michael ever run on a local model (the "full offload for small businesses"
  case)? Recommendation: not in the first cut; revisit with data from local members.
- **Q2.** Servers that speak only the OpenAI format: (a) not supported, the probe says so; (b)
  we document a third party translator the owner runs; (c) we ship a small translator in the
  app. Recommendation: (a) in the first cut; rumplin's servers all speak `/v1/messages` (2026-12-09), so the asker needs no translator.
- **Q3.** Which addresses are allowed? Recommendation: this computer and private networks;
  public addresses only over `https`.
- **Q4.** Plain `http` to another machine on the network: allow with one confirm per server,
  or require a token or `https`? Recommendation: allow with the confirm; rumplin's setup is
  exactly this.
- **Q5.** Should a member on a network server without TLS have Can send held for approval?
  Recommendation: no; keep the owner's Access choice and rely on the confirm.
- **Q6.** How long may a local member wait before Michael tells the owner? Recommendation: 30
  minutes, once per outage.
- **Q7.** Show a cost figure for local work (electricity, hardware)? Recommendation: no.
- **Q8.** A server whose loaded context is too small for Claude Code's prompt (its system
  prompt, tools and our house rules are tens of thousands of tokens): warn or refuse?
  Recommendation: warn on the red or amber dot's InfoTip when the server reports its context
  (llama-server `/props`, LM Studio's model info) under 64k; never refuse, it is the owner's
  choice.
- **Q9.** Windows has no shell sandbox yet (#187), so a member there can already reach the
  internet, and a bad local server could steer it to. Offer local models on Windows in the
  first cut, or hold them back until #187 lands? Recommendation: Mac and Linux first; Windows
  once its sandbox exists. Windows ships every release, so this means the Local model row is
  hidden there, not a separate build.

## Live probes before build

Unknowns only a real run settles. Each records what Claude Code actually does.

| ID | Probe |
|---|---|
| L1 | llama-server and LM Studio, current versions, Qwen: does `claude --model <name>` with `ANTHROPIC_BASE_URL` complete a turn with tool calls, streaming and our hooks? |
| L2 | With a recording server: no `x-api-key`, no account bearer, only `ANTHROPIC_AUTH_TOKEN`, across start, resume, compaction, WebFetch and a subagent. Run in a really signed in business Claude folder (account login in the keychain), with `claudeAuth: 'apiKey'`, with `CLAUDE_CODE_OAUTH_TOKEN` in the parent environment, and with `CLAUDE_CODE_USE_BEDROCK` plus `AWS_*` in it. The server also answers once with a redirect to another host: record whether the client follows it and what it sends. |
| L3 | Does `ensureClaudePermissionsAccepted` or any first run prompt stop a token signed in session? |
| L4 | What `cost_usd` and `claude_code.cost.usage` report for an unknown model. |
| L5 | Are the Claude account's connectors loaded in a session signed in by token with a custom base URL? |
| L6 | What Claude Code does on a refused connection mid turn: retries, timing, the error it ends with, and what the collector receives. |
| L7 | Does any beta header or request field break either server without `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS`? |
| L8 | Windows: the same L1 run (Windows ships every release). |
| L9 | What a command run by a local member can read of its own Claude Code process's environment, on Mac and Linux, inside the member's sandbox. |
| L10 | With `DISABLE_TELEMETRY` and `DISABLE_ERROR_REPORTING` set, does Claude Code still export OpenTelemetry to our loopback collector? Each switch alone too. |

## Implementation outline

- `src/shared/localModels.ts` (new, pure): types, address validation and classification
  (this computer, private, public), model name rules, probe result classification, the env
  builder for a local member (adds and removals), the roster line.
- `src/main/ptyEnv.ts`: `buildPtyEnv` accepts a removal list applied after all layers.
- `src/main/index.ts` spawn path: read the member's local setting; refuse for Research and
  Michael; probe; skip `claudeAuthEnv` and the signed out check; add the env and removals;
  scrub on. Reprobe loop and waiting state beside `workerWake`; `spawnPty` returns a waiting
  outcome that restore, add and restart understand.
- `isLocalMember(agentId)` checked in `onClaudePlan`, in `onPlanSignal` before its early
  return, in `runningClaudePtys` and in the sign in check at start. `heldByBreak` gains a
  `local` input at both callers (`useHive.ts:1080`, `index.ts:7547`), with the local flag on
  the renderer's agent record. `countsTowardErrorStorm` gains a `waiting` input.
  `WatchMember` gains a `waiting` flag (`silentBeat`, `silentWatch.ts`).
- The spawn result type in `src/preload/index.ts` gains `waiting`.
- The reprobe loop: per member in main, cancelled on archive, delete, close, a setting change,
  business switch and quit; config and registry read again before each start.
- `MemberModelFact` gains `local`; `teamAdvice.ts` skips local members.
- `src/main/localModelProbe.ts` (new): `GET /v1/models`, a one token `POST /v1/messages`,
  context read where the server offers it; timeouts; never follows a redirect to another host.
- `src/main/telemetry.ts`, `src/main/pricing.ts`: zero cost for local members and models.
- `src/main/config.ts`: `localModels: { servers, members }` with per server confirm record;
  secret refs `localmodel:<server id>`; included in backup without the secret, like other
  integrations. `localModels` goes in `BUSINESS_KEYS` (`src/main/officeKeys.ts`), so each
  business has its own servers and members; the secret store is already per business, and
  the renderer's config mirror and defaults get the key too.
- `src/shared/agentAccess.ts` and `CapabilitiesTab.tsx`: greyed Claude connectors for a local
  member (if L5 says so); `accessLine` gains the local model part for Michael.
- `EditAgentModal.tsx`, `CommandCenterPanel.tsx`: the fields and the floor picker row.
- Pulse cost cell: Local.
- Behind a build flag (`SHOW_LOCAL_MODELS` in `src/shared/buildFeatures.ts`), on in dev, off in
  release until L1 to L10 pass and the owner turns it on.

## Tests

Unit (pure, `src/shared/localModels.ts`):
- Address rules: accepts `http://127.0.0.1:1234`, `http://[::1]:8080`, `http://192.168.1.20`,
  `https://models.example.com`, and a trailing slash (stored without it); refuses
  `http://user@host`, `http://user:pass@host`, percent encoded user info, a path, a query
  string, other schemes, empty host; classifies this computer, private and public correctly,
  IPv6 included.
- Model names: length cap, no whitespace or quotes, survives `buildSpawnCommand` as one arg.
- Probe classification: refused, timeout, 401 or 403, 404 on `/v1/messages`, model missing,
  OpenAI only shape, success.

Unit (env, `ptyEnv` and the env builder):
- A local member gets `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN` (token or placeholder), all
  model alias variables, the scrub and the telemetry switches.
- A local member never has `ANTHROPIC_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN`, whether they came
  from the parent environment, `CLAUDE_CONFIG_KEEP` or `claudeAuthEnv`.
- With `CLAUDE_CODE_USE_BEDROCK` or `CLAUDE_CODE_USE_VERTEX` and `AWS_*`,
  `GOOGLE_APPLICATION_CREDENTIALS` or `CLOUDSDK_*` in the parent environment, a local member
  has none of them, and neither do the commands it runs.

Unit (plan and status):
- `onClaudePlan`, `heldByBreak` and `runningClaudePtys` are false or leave out a local
  member; a local member's `StopFailure` (sign in, limit, credit) never starts an office stop
  and puts it in waiting (the signal reaches the local branch, not the early return).
- During an office stop, queued delivery in the renderer and the inbox wake beat in main
  both still reach a local member, and still hold a Claude member.
- A local member's errors count toward a storm while its server answers, and not while it
  is waiting.
- A signed out Claude account does not block a local member's start.
- The silent watch opens no episode for a waiting member, closes one already open without
  the "left the team" message, and still sends that message for a member really removed.
- Reprobe loop: a member archived, deleted, switched back to Claude or given a new address
  while waiting is never started by the old loop; a business switch and quit stop every loop;
  several waiting members on one server share one probe and start one after another.
- Model advice never names a local member, even when its model is named like a catalog id.

Renderer (waiting outcome):
- Restore, add and restart with a waiting result keep the member on the floor as waiting, do
  not record it as a failed restore, and do not throw.
- A Claude member's environment is byte for byte what it is today.
- Research and Michael with a local setting in config spawn on Claude, and the refusal is
  logged.
- The removal list is applied after layer 3.

Unit (cost):
- The transcript fallback costs every record of a local member at zero, even when its model
  is named like a Claude model; Sonnet 4 is still the default for an unknown id on a Claude
  member.
- `pulseModels()` marks a local member, and Pulse shows Local for it.
- The collector records tokens and zero cost for a local member even when `cost_usd` is
  nonzero.
- Plan share ignores local work.

Unit (access and roster):
- `agentAccessSummary` and `accessLine` with a local member (connectors greyed, not removed).
- Michael's roster line for a local member; no line for Claude members.

Integration (CI, no real model):
- A fake Anthropic compatible server in the test (Node `http`): the probe against it for every
  classification above; the reprobe loop moving a member from waiting to started; the inform
  to Michael sent once each way.
- The recording server asserts the headers it received (the L2 check, as a regression test,
  using a stub CLI that sends what the env says).

Renderer:
- Engine section: Local model row shows exactly three fields; Research's Model row is read
  only; the token field never renders a saved value; status dot states.
- Every new string passes the existing copy checks (no dashes, plain words).

Live (before ship, recorded in the PR): L1 to L10.

## Failure modes

| Failure | What happens | Owner sees |
|---|---|---|
| Server off at start | Member not started, reprobe with back off | Waiting on the floor, red dot |
| Server stops mid turn | Turn ends with an API error, member waits, resumes later | Waiting; Michael informed |
| Model not loaded | Probe says so, member waits | Red dot, "no model named ..." |
| Wrong format (OpenAI only) | Probe says so, member never starts | Red dot, format reason |
| Token wrong | 401 or 403 classified | Red dot, "asked for a token" |
| Context too small | Starts; may fail on long turns | Amber dot, warning in InfoTip (Q8) |
| Very slow model | Long turns; `API_TIMEOUT_MS` raised | Slow member, nothing new |
| Secret store unavailable | Token cannot be saved; fails closed | The existing secret store message |
| Spoofed server on the network | Bounded by the member's Access tab and hooks | The confirm at first save |
| Local server refuses with 401 or 429 | That member waits; the office is not stopped | Waiting on that member only |
| Claude plan stops the office | Local members keep working; Michael is held | Local members busy during a stop (B11) |
| Bedrock or Vertex set in the owner's environment | Switches and their credentials removed for local members | Nothing |

## Outside voice (DeepSeek V4 Pro adversarial pass, 2026-12-09)

One pass (codex, model deepseek-v4-pro, read only) on the first draft. Its verdict: not safe
to build as written. Each finding was checked against the code:

| # | Finding | Verdict | Change |
|---|---|---|---|
| 1 | Bedrock and Vertex switches and their cloud credentials survive the local member's env and the scrub. | Confirmed (`ptyEnv.ts:39`, `:60`, `:84`). | Removed for local members; tests and L2 extended. |
| 2 | The business's Claude folder holds the sign in; removing two env vars does not prove it is never sent. | Confirmed as an unproven assumption. | L2 runs in a real signed in folder; isolated folder named as the fallback. |
| 3 | A local member counts as on the Claude plan: its server's 401 or 429 stops the office, office stops hold it, Claude sign in blocks and restarts it. | Confirmed (`index.ts:2657`, `hooks.ts:575`, `officeBreak.ts:51`, `index.ts:3614`, `:6254`). | New section and `isLocalMember`; B11. |
| 4 | Claude Code's client may follow redirects or resolve DNS again. | Partly: a bad server can already pass everything on, so trust is unchanged; only the public `https` rule is at stake. | L2 tests a redirect; names versus literal addresses decided from it. |
| 5 | "Only Research uses the internet" is false on Windows. | Confirmed (`webAccess.ts:14`, #187), true today for every member. | Doc corrected; Q9. |
| 6 | No waiting outcome: restore, add and restart treat server down as failure. | Confirmed (`useRestoreTeam.ts:135`). | Waiting outcome added. |
| 7 | The silent watch would open a "not reporting" card for a stalled local member. | Confirmed (`index.ts:845`, `silentEngine.ts`). | Waiting members left out of it. |
| 8 | The transcript fallback prices by model string; Pulse cannot tell a member is local. | Confirmed (`transcript.ts:271`, `index.ts:1057`). | Zero by member; `local` flag in `pulseModels`. |
| 9 | `localModels` is not placed in `BUSINESS_KEYS`. | Confirmed (`officeKeys.ts`). | Business key. |
| 10 | Tests miss the above. | Confirmed. | Tests added. |
| 11 | "The router already holds mail" was wrong. | Confirmed: mail just stays in the inbox with no terminal. | Wording fixed. |
| 12 | `URL_PASSWORD_RE` misses `http://user@host`; trailing slash not normalised. | Confirmed (`ptyEnv.ts:53`). | `new URL` checks; tests. |

It found no gap for background checks, hidden sessions or scheduled jobs (they follow
Michael's engine).

### Second pass (DeepSeek V4 Pro, 2026-12-09)

The second and last pass allowed, on the revised doc. Its verdict: not safe to build, because
B11 was not wired through the real hold call sites and the waiting and sign in fallbacks had
holes. Each finding was checked against the code:

| # | Finding | Verdict | Change |
|---|---|---|---|
| 1 | `heldByBreak` takes only a provider; queued delivery and the inbox wake beat would still hold local members, so B11 fails. | Confirmed (`useHive.ts:1080`, `index.ts:7547`, `officeBreak.ts:51`). | `local` input at both callers; flag on the renderer's agent record. |
| 2 | The reprobe loop has no cancellation: a deleted or archived waiting member could be started when the server returns. | Confirmed (no terminal to kill; `hive:setArchived` only archives). | Loop owned by main, cancelled on every exit path, state read again before a start. |
| 3 | The fallback folder was described wrongly: `isolatedConfigDir` points secure storage at the business Claude folder. | Confirmed (`hiddenClaude.ts:219`); my claim was wrong. | Both variables point at the member's own folder; the helper is not reused as is. |
| 4 | `countsTowardErrorStorm` has no waiting input. | Confirmed (`officeBreak.ts:60`). | `waiting` input; errors count unless waiting. |
| 5 | `onPlanSignal` returns early for members not on the plan, so the local branch is never reached. | Confirmed (`index.ts:2630`). | Local branch before the return. |
| 6 | Leaving a waiting member out of the beat makes the watch tell Michael it left the team. | Confirmed (`silentWatch.ts:155`); the function is `silentBeat`, not `members()`. | `waiting` flag on `WatchMember`; quiet close. |
| 7 | Pulse's model advice would treat a Claude named local model as a Claude model. | Confirmed (`teamAdvice.ts:206`, `:256`). | Advice skips local members; `local` in `MemberModelFact`. |
| 8 | The telemetry switches might also stop our OpenTelemetry export. | Plausible, undocumented. | L10; keep only a switch that leaves the export running. |
| 9 | The local token stays in the Claude Code process's own environment. | Confirmed; same as the Anthropic key today. | Accepted and stated; L9. |
| 10 | The third spawn outcome needs a change to the spawn result type. | Confirmed (`preload/index.ts:592`). | `waiting` field; all three callers named. |
| 11 | "Never over IPC" for the secret store, and `members()`, were inaccurate. | Confirmed (writes go over IPC one way; `silentBeat`). | Wording fixed. |

No third pass: the repo rule caps adversarial passes at two. The fixes above have not been
reviewed by a fresh pass; the owner's review is the next check.

## Not in scope

- A local model for Michael or Research.
- Any engine other than Claude Code (Codex, Gemini stay hidden).
- A translator for OpenAI only servers (Q2).
- Picking or suggesting a model for the owner, or moving members between Claude and local.
- Load balancing several members across several servers beyond one address per member.
- A cost figure for local hardware (Q7).
