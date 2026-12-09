# Local models for chosen team members (issue #237)

Status: Draft, 2026-12-09. Not reviewed. Not built.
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
  OS keychain, write only from the renderer, read main only, never over IPC; fails closed when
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
   Validated in the renderer and again in main: `http` or `https`, a host, an optional port,
   no user or password in the URL (the same pattern `URL_PASSWORD_RE` already catches), no
   query string.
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
one (the owner's token, or a fixed placeholder such as `local` when the server has no login),
and `ANTHROPIC_API_KEY` and `CLAUDE_CODE_OAUTH_TOKEN` are removed from its environment.
`buildPtyEnv` gains a per agent removal list for this, because layer 3 can only add today.
`claudeAuthEnv()` is skipped for a local member. A live probe (below) confirms with a recording
server that no `x-api-key` and no account bearer ever arrive.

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

### When the server is down

No automatic switch to Claude, ever (OD4). The member waits.

- **At start.** The probe fails, so the member is not started. Its floor status reads
  "Waiting for its local model". Mail stays in its inbox (the router already holds mail for a
  member that is not at a safe idle prompt). Main reprobes with back off (30 s, 1 min, 2 min,
  capped at 10 min) and starts the member when the server answers.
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
- **Fallback path.** `pricing.ts` prices an unknown id as Sonnet 4. `priceFor` gains a zero
  price for a model the office marked local, so the transcript reconciler never invents spend.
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
   commands (`CLAUDE_CODE_SUBPROCESS_ENV_SCRUB`).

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

The Research rule holds: the member's shell keeps its empty `sandbox.network`
(`src/shared/webAccess.ts`). Only Claude Code's own model calls go to the owner typed address,
the same class of traffic as calls to Anthropic today. No member gains a way to reach any
address of its own choosing.

### Telemetry and privacy

Claude Code's own telemetry to Anthropic (not our OTLP collector) still runs for a local
member unless `DISABLE_TELEMETRY` and `DISABLE_ERROR_REPORTING` are set. The first cut sets
both for local members: an owner who chose a local model for a member has said that member's
work stays home. Our loopback OTLP collector is unchanged.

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
- Proposed: local members get it too, so their token never reaches a command they run.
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

## Live probes before build

Unknowns only a real run settles. Each records what Claude Code actually does.

| ID | Probe |
|---|---|
| L1 | llama-server and LM Studio, current versions, Qwen: does `claude --model <name>` with `ANTHROPIC_BASE_URL` complete a turn with tool calls, streaming and our hooks? |
| L2 | With a recording server: no `x-api-key`, no account bearer, only `ANTHROPIC_AUTH_TOKEN`, across start, resume, compaction, WebFetch and a subagent; also with `claudeAuth: 'apiKey'` and with a `CLAUDE_CODE_OAUTH_TOKEN` in the parent environment. |
| L3 | Does `ensureClaudePermissionsAccepted` or any first run prompt stop a token signed in session? |
| L4 | What `cost_usd` and `claude_code.cost.usage` report for an unknown model. |
| L5 | Are the Claude account's connectors loaded in a session signed in by token with a custom base URL? |
| L6 | What Claude Code does on a refused connection mid turn: retries, timing, the error it ends with, and what the collector receives. |
| L7 | Does any beta header or request field break either server without `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS`? |
| L8 | Windows: the same L1 run (Windows ships every release). |

## Implementation outline

- `src/shared/localModels.ts` (new, pure): types, address validation and classification
  (this computer, private, public), model name rules, probe result classification, the env
  builder for a local member (adds and removals), the roster line.
- `src/main/ptyEnv.ts`: `buildPtyEnv` accepts a removal list applied after all layers.
- `src/main/index.ts` spawn path: read the member's local setting; refuse for Research and
  Michael; probe; skip `claudeAuthEnv`; add the env; scrub on. Reprobe loop and waiting state
  beside `workerWake`.
- `src/main/localModelProbe.ts` (new): `GET /v1/models`, a one token `POST /v1/messages`,
  context read where the server offers it; timeouts; never follows a redirect to another host.
- `src/main/telemetry.ts`, `src/main/pricing.ts`: zero cost for local members and models.
- `src/main/config.ts`: `localModels: { servers, members }` with per server confirm record;
  secret refs `localmodel:<server id>`; included in backup without the secret, like other
  integrations.
- `src/shared/agentAccess.ts` and `CapabilitiesTab.tsx`: greyed Claude connectors for a local
  member (if L5 says so); `accessLine` gains the local model part for Michael.
- `EditAgentModal.tsx`, `CommandCenterPanel.tsx`: the fields and the floor picker row.
- Pulse cost cell: Local.
- Behind a build flag (`SHOW_LOCAL_MODELS` in `src/shared/buildFeatures.ts`), on in dev, off in
  release until L1 to L8 pass and the owner turns it on.

## Tests

Unit (pure, `src/shared/localModels.ts`):
- Address rules: accepts `http://127.0.0.1:1234`, `http://[::1]:8080`, `http://192.168.1.20`,
  `https://models.example.com`; refuses a user or password in the URL, a query string, other
  schemes, empty host; classifies this computer, private and public correctly, IPv6 included.
- Model names: length cap, no whitespace or quotes, survives `buildSpawnCommand` as one arg.
- Probe classification: refused, timeout, 401 or 403, 404 on `/v1/messages`, model missing,
  OpenAI only shape, success.

Unit (env, `ptyEnv` and the env builder):
- A local member gets `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN` (token or placeholder), all
  model alias variables, the scrub and the telemetry switches.
- A local member never has `ANTHROPIC_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN`, whether they came
  from the parent environment, `CLAUDE_CONFIG_KEEP` or `claudeAuthEnv`.
- A Claude member's environment is byte for byte what it is today.
- Research and Michael with a local setting in config spawn on Claude, and the refusal is
  logged.
- The removal list is applied after layer 3.

Unit (cost):
- `priceFor` returns zero for a local model, and Sonnet 4 is still the default for an unknown
  Claude id.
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

Live (before ship, recorded in the PR): L1 to L8.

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

## Not in scope

- A local model for Michael or Research.
- Any engine other than Claude Code (Codex, Gemini stay hidden).
- A translator for OpenAI only servers (Q2).
- Picking or suggesting a model for the owner, or moving members between Claude and local.
- Load balancing several members across several servers beyond one address per member.
- A cost figure for local hardware (Q7).
