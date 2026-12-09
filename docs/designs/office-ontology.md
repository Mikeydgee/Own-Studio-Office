# Business ontology: what the office has learned, approved by the owner

Owner, 2026-12-06:

> ontology is now getting very popular in the world of agentic ai. one thing that we can take
> advantage is generating ontology from the knowledge learned so far from the running dbm
> instance ... we can reverse engineer to generate it from the knowledge learned by agents via
> either owner telling, michael telling or agents recording based on wht they do. This will be
> useful to a business owner to view it and have the opprtunity to refine.

Decided the same day, after the research below:

> 1. let agents continue to refine and build artifacts that can go to ontology.
> 2. michael will surface when any new such thing is discovered for owner as a card
> 3. yes owner will approve everything that becomes ontology
> 4. so for referring agents can only refer approved copy of ontology which no one can modify
>    directly unless approved by owner.

Status: phases 1 to 3 built 2026-12-06 on the running branch, not yet shipped. Every question in
sections 9, 10 and 11 is decided: the owner took each recommendation, so behavior changes B1 to B4
apply, and the dictionary stays separate from Company foundations but linked, with foundations
changes F1 and F2.

As built, where it differs from the plan above:
- **Delivery.** Agents get the approved dictionary through the hook that already delivers their
  foundations section, sent at session start and again when it changes. Up to `CONTEXT_MAX`
  (4000 characters) they get the whole copy. Above that they get the term names and the copy's id,
  and look the rest up in company knowledge.
- **F1 is narrow.** A member's learned foundations answer goes to Michael instead of going live
  only when the approved dictionary has rules on that question's term (`Ontology.rulesFor`). A
  term's meaning holds no value, so a question with no rules on its term is never held. Michael
  checks the answer against those rules.
- **F2, superseded 2026-12-06 (section 13).** The app no longer asks for the word behind each
  answered foundation question. A term still links to its foundation question when it passes the
  checks (section 13).
- **Card volume.** Michael is told about candidates one at a time, three per local day. Further
  ones wait, and on the next day's first fleet beat Michael gets them as one list card
  (`"ontology": [ids]`). The owner decides three items at a time, as a card's questions page
  (owner, 2026-12-08: a daily list of 15 was a lot to face). A decided item leaves the card at
  once and the next takes its place, Next skips ahead and comes back round, and the card counts
  those decided (`cardPage`, `skipAheadPage`).
- **First fill.** Once the hive runs, Michael is asked a single time to ask each member for what it
  already knows, and to tell them where the checks are: the paragraph of their instructions
  that starts "Business dictionary:", and "Messages the app answers" in PROTOCOL.md. On
  2026-12-06 the first ask named neither; the members searched PROTOCOL.md, found no format, and
  Michael told them to hold and told the owner the instructions were missing. Owner 2026-12-07:
  an office whose first ask left the dictionary empty is asked once more (round 2), Michael
  withdraws any such card, and he never puts the app's own workings on Needs you.
- **The app's own names stay out (owner, 2026-12-08).** "Needs you" reached the owner as a term:
  the office writes about the app, so its release notes and customer replies passed the checks.
  The second check now says the names of the app's own screens and parts (Needs you,
  Pulse, the task board) fail it in every office, even one that writes about the app, since they
  describe how the office runs and every member's instructions already define them.
- **Names.** The owner sees "Business dictionary" (question 1 in section 10): the copy in company
  knowledge is titled "Business dictionary" and tagged `ontology`, and Settings, Memory & Knowledge
  has a Business dictionary section.
- **IPC.** `ontology:get` and `ontology:decide`, plus the owner's own `ontology:add`,
  `ontology:edit`, `ontology:retire` and `ontology:merge`; main pushes `ontology:changed`.
- **Tests.** One file, `test/ontology.test.cjs`, in place of the five files section 7 lists.
- **Reset and moving the office.** Reset erases `ontology.json` and any copy of it that could not
  be read (`factoryReset.ts`), and a new office folder gets it (`copyOfficeData` in `homeFolder.ts`).

## 0. Research behind it

Deep research, 2026-12-06: 104 agents and 22 sources. Each claim was checked by three skeptical reviewers; 21 claims survived and 4 were refuted.

- **Generated terms are reliable; generated relationships are not.** Best results on the
  LLMs4OL 2024 and 2025 benchmarks:
  - Term typing: about 0.94 F1 on some datasets, with wide variance.
  - Is-a hierarchy: about 0.21 to 0.66 F1.
  - Business relationships: about 0.08 F1.

  So the office drafts terms with confidence, and treats relationships as suggestions only.
- **Constrained generation beats open prompting.** Rules, a supplied list of candidate types,
  and questions agreed up front all beat letting a model invent a schema. We seed with types the
  app already has (section 3.2).
- **Production pattern: a fixed core plus free text at the edges** (Graphiti). Links that match
  no declared type are kept as free text. Here, the approved ontology is the fixed core and
  member proposals are the edges.
- **Keep the source of every fact, with two timelines** (Zep/Graphiti): when it was true in
  the business, and when the office learned it. Every item can then show who said it, when,
  and the exact words.
- **No system found uses who said it to settle a conflict.** Graphiti lets the newer fact win.
  We add our own rule: the owner's approved copy wins until the owner changes it.
- **Agent vocabulary starts as a draft that a person approves** (OpenMetadata glossary).
  Agents read the ontology through tools, and writes go through governed actions
  (Palantir Ontology MCP, beta).
- **Wrong suggestions mislead reviewers.** In one small study (n=19), they cut reviewer
  accuracy by about 28 points. So the card shows the quote and who said it, and Accept is
  never pre-selected.
- **Gaps:** nothing was verified on file formats, on a graph view versus a list, or on whether
  an ontology measurably reduces agent mistakes. Those choices below are design judgment.

## 1. What it is

The office keeps two separate things:

- **Drafts.** Candidate items that members and Michael build and refine as they work. Drafts
  are never used as truth.
- **The approved ontology.** Only items the owner approved. This is the one copy that members
  and Michael refer to, and nobody changes it without the owner's approval.

An item is one of three kinds:

| Kind | Example | Fields |
| --- | --- | --- |
| Term | Retainer client: a customer billed a fixed monthly fee | name, definition, aliases, type |
| Relationship | A project belongs to one customer | subject term, verb, object term, how many (one or many) |
| Rule | Quotes over 5,000 need the owner's sign off | text, terms it applies to |

`type` comes from the seed list (section 3.2) or is "other". A relationship can only join two
approved terms.

## 2. The flow

```
member or Michael learns something while working
        │  outbox {"to":"ontology", "ontology":{op, kind, ..., quote, ref}}
        ▼
Ontology (main, single writer, private/ontology.json)
        │  source check (owner said? which message?), dedupe by name + aliases
        │  new candidate, or a conflict with an approved item
        ▼
inform to Michael ("new ontology candidate <id>")
        ▼
Michael raises a Needs you card  (humanQA kind "ontology", candidate id)
        ▼
owner: Approve · Edit and approve · Merge into … · Reject      (nothing pre-selected)
        │  IPC ontology:decide
        ▼
Ontology moves it into approved, keeps history, republishes the read-only copy
        ▼
members and Michael read the approved copy (company knowledge, tag "ontology")
```

### 2.1 Members and Michael build drafts (decision 1)

- This is a new hive route, `"to":"ontology"`, built like `"to":"foundations"`
  (`src/main/hive.ts:4097`). The ops are:
  - `add`: a new candidate.
  - `refine`: better wording, an alias, or more evidence for an existing draft.
  - `change`: a proposed edit to an approved item.
  - `retire`: an approved item that no longer holds.
- Every op carries a `quote` (the words that showed it, 200 characters at most) and a `ref`
  (a message id, card id, file path or company knowledge doc id). Ops without them are dropped
  and logged.
- **Source check.** It follows the same rule as foundations (`foundations.ts:765`). An item a
  member says the owner told them is marked `owner` only if `ref` matches a real owner message
  in `owner-said.jsonl`. Otherwise it is marked as the member's own observation.
- **Refining keeps one draft.** A `refine`, or an `add` whose name or alias matches an open
  draft, merges into that draft. Its evidence list grows and no new card is raised. So members
  can keep improving a draft without flooding the owner.
- **Private memory stays private.** Members propose from their own work and their own notes.
  The app never reads one member's memory to build drafts.

### 2.2 Michael surfaces each new candidate (decision 2)

- The Ontology writer tells Michael once per new candidate, and once per conflict. Evidence
  added to an open draft never tells him again.
- Michael owns the card, like every card. He raises a blocked card with a humanQA entry
  `{"kind":"ontology","ontology":"<candidate id>"}` and closes it when the owner decides.
- If the owner rejects a candidate, the same name is not raised again unless new evidence
  arrives from a different source.

### 2.3 The owner approves everything (decision 3)

- No item enters the approved ontology any other way. That includes items the owner said
  directly: they still get a card, marked "You said this", so the owner sees the exact wording
  before it becomes the rule.
- The card shows:
  - the item in plain words,
  - who said it, when, and the quote, with the source opened behind an InfoTip,
  - for a `change` or a conflict, the approved line beside the proposed line (reusing
    `lineChanges` from `workStyleText.ts`),
  - for a likely duplicate, the approved term it may match.
- Buttons: **Approve**, **Edit**, **Merge into**, **Reject**. None is pre-selected, and Enter
  does nothing until one is chosen.
- Relationships and anything marked low confidence show a short line under the item. Draft
  text, card text without dashes: "Suggested from one source. Check before approving."

### 2.4 Agents read only the approved copy (decision 4)

- **Where it is kept.** `private/ontology.json` holds drafts, approved items and history. No
  agent can reach `private/`.
- **The read-only copy.** On each approval the app writes a read-only copy into company
  knowledge, titled "Business ontology" and tagged `ontology`, the same way
  `Foundations.publishCopy` works (`foundations.ts:998`). The older copy is removed. Settings
  shows it read-only, like the foundations copy.
- **How agents read it.** Through the existing read-only `kg` CLI (`kg get`, `kg search`),
  plus one prompt line built like `companyKnowledgeLine` (`hive.ts:334`):

  > Use the business ontology in company knowledge for what words mean and the rules that hold.
  > It is the owner's approved copy. If your work shows something missing or wrong, send it to
  > the ontology; never work from your own version.

- **Live updates.** When the copy changes, members get a one-line note through the existing
  knowledge update hook (`hooks.ts:1206`).
- **Nothing edits the copy directly.** Agents have no write path to company knowledge. The
  app rewrites the copy only from `approved`, which changes only through `ontology:decide` or
  the owner's own edit on the Ontology screen.

## 3. Data

### 3.1 `private/ontology.json`

```ts
type OntologyKind = 'term' | 'relation' | 'rule'
type OntologySource = 'owner' | 'michael' | 'member'

interface OntologyEvidence {
  by: string              // agent id, or 'owner'
  source: OntologySource  // owner only when ref matches owner-said.jsonl
  ref: string             // message id, card id, file path, kg doc id
  quote: string           // the words that showed it, 200 chars at most
  at: string              // when the office learned it
  trueFrom?: string       // when it became true in the business, if said
}

interface OntologyItem {
  id: string
  kind: OntologyKind
  name: string            // term name, or a short label for a relation or rule
  definition?: string     // terms
  aliases?: string[]      // terms
  type?: string           // terms: seed type or 'other'
  subject?: string; verb?: string; object?: string; many?: boolean  // relations (term ids)
  text?: string           // rules
  appliesTo?: string[]    // rules (term ids)
  evidence: OntologyEvidence[]
}

interface OntologyFile {
  v: 1
  approved: (OntologyItem & { approvedAt: string, version: number })[]
  drafts: (OntologyItem & { op: 'add'|'change'|'retire', target?: string,
                            raisedAt?: string, conflict?: boolean })[]
  history: (OntologyItem & { approvedAt: string, until: string, why: 'changed'|'retired'|'merged' })[]
  rejected: { name: string, at: string, sources: string[] }[]
}
```

### 3.2 Seed types (constrained generation)

Taken from what the app already knows, so members pick a type instead of inventing one:

- person roles (the office's job roles)
- the nine records from `foundations-rules-not-records.md`: customer, reference, deal, support
  case, project, invoice or bill, supplier, stock item, booking
- product or service
- task card
- other

### 3.3 Approved copy format

The copy is plain Markdown in company knowledge, so every engine can read it with no new tool:

```
# Business ontology

## Terms
- **Retainer client** (customer). A customer billed a fixed monthly fee. Also: monthly client.

## Relationships
- A project belongs to one customer.

## Rules
- Quotes over 5,000 need the owner's sign off.
```

An export to SKOS or JSON-LD can come later, if someone asks for it (section 12).

## 4. The owner's screen

The screen uses the less-verbose-UI rule: fields only, and explanations behind an InfoTip.

- **Where.** In Settings, under Memory & Knowledge, as an **Ontology** section next to the
  company knowledge list. It is a list with three groups: Terms, Relationships, Rules.
- **Rows.** Each row shows the name and a one-line definition. An InfoTip holds who said it,
  when and the quote. A small pill shows the number of open drafts, and opens Needs you
  filtered to ontology cards.
- **Owner actions.** Rename, edit, merge two terms, and retire. These are the owner's own
  edits, so they apply at once, record history, and republish the copy.
- **Templates.** The view is built from `MemoryNotes.tsx` (entries grouped with their
  source) and `KnowledgeDocList.tsx` (rows with a read-only pill).
- **No graph in the first phase.** The research found nothing on graph versus list for owners
  who are not experts, and the owner prefers short screens.

## 5. Conflicts and the owner's word

- An approved item is the rule until the owner changes it.
- When a member's work contradicts an approved item, the member sends a `change` or `retire`
  with the quote. It becomes a conflict draft. Michael raises it as a card that shows both
  versions, and members keep following the approved item meanwhile.
- When two drafts disagree, they are shown together on one card, and the owner picks one or
  writes their own.

## 6. Code map

| Piece | File | Built like |
| --- | --- | --- |
| Writer, source check, dedupe, publish | `src/main/ontology.ts` (new) | `src/main/foundations.ts` |
| Types, card detection, Markdown render | `src/shared/ontology.ts` (new) | `src/shared/foundations.ts` |
| Hive route `"to":"ontology"` | `src/main/hive.ts` beside 4097, drop lists at 3363 and 3636, `onOntology` setter | foundations route |
| Member and Michael instructions | `teamMemberInstructions`, `michaelInstructions`, `PROTOCOL_BUSINESS_MD` in `hive.ts` | foundations lines |
| Prompt line | `hive.ts` near `companyKnowledgeLine` | |
| IPC `ontology:list`, `ontology:decide`, `ontology:edit` | `src/main/index.ts`, `src/preload/index.ts` | `foundations:*` |
| Card | `src/renderer/src/components/OntologyCard.tsx` (new), in `AskMeTab` | `FoundationCard.tsx` |
| Settings section | `src/renderer/src/components/OntologyList.tsx` (new) | `MemoryNotes.tsx` |
| Copy text | `src/renderer/src/i18n/locales/en.json` (no dashes, `{{godName}}`) | |
| Reset and backup | `src/main/factoryReset.ts` `PRIVATE_ENTRIES`, `src/main/backup.ts` | `foundations.json` |
| Docs | `docs/FEATURES.md`, `docs/ARCHITECTURE.md`, `HIVE.md`, `CHANGELOG.md` | |

## 7. Tests

| Test | What it checks |
| --- | --- |
| `test/ontology.test.cjs` | The route accepts add, refine, change and retire; drops ops without a quote and ref; dedupes by name and alias; refine never re-informs Michael; owner source only with a matching owner-said id |
| `test/ontology-approve.test.cjs` | Only `ontology:decide` and owner edits move items into approved; history is kept; the copy is republished and the old copy removed; a rejected name is not raised again without new evidence |
| `test/ontology-readonly.test.cjs` | The copy in company knowledge is read-only in Settings; no agent write path to `private/ontology.json` (member wall) |
| `test/ontology-card.test.cjs` | The card shows quote, speaker and both versions on a change; no button is pre-selected |
| `test/ontology-conflict.test.cjs` | A member contradiction becomes a conflict draft; approved stays in force |
| existing `no-dashes`, `i18n-god-name`, `i18n-keys-exist`, `member-memory-private` | Still pass |

## 8. Phases

1. **Draft to approved.** Store, route, Michael card, approval, read-only copy, prompt line.
   Terms and rules only.
2. **The owner's screen.** The Ontology list in Settings with edit, rename, merge, retire and
   history.
3. **Relationships.** Relationship drafts between approved terms, shown as plain sentences.
4. **Later, if asked.** Export as SKOS or JSON-LD, and a graph view.

## 9. Agent behavior changes (each needs the owner's decision)

| # | Today | Proposed | Who | What the owner sees |
| --- | --- | --- | --- | --- |
| B1 | Members note what they learn in their own memory or in records | Members also send candidate terms, rules and relationships to the ontology route, with a quote and source, and refine open drafts | Every member and Michael | Nothing until a new candidate exists |
| B2 | Michael raises cards for owner asks and foundations | Michael raises one card per new ontology candidate and per conflict | Michael | An ontology card in Needs you |
| B3 | Members work from memory, records, foundations and company knowledge | Members and Michael treat the approved ontology as the meaning of business words and the rules that hold, above their own notes | Every member and Michael | More consistent wording; drafts when something is missing |
| B4 | The newer fact usually wins | A member's observation never overrides an approved item; it becomes a conflict card and the approved item stays in force | Every member and Michael | Conflict cards showing both versions |

## 10. Open questions for the owner

Decided by the owner, 2026-12-06: take every recommendation below and build phases 1 to 3.
That also approves behavior changes B1 to B4. Phase 4 stays "later, if asked".

1. **Name on screen.** Is "Ontology" the word owners see, or something plainer like
   "Business dictionary"? Recommendation: "Business dictionary" on screen, with "ontology"
   in the InfoTip.
2. **Card volume.** One card per candidate (your decision 2), or one daily card that lists
   that day's candidates when there are more than three? Recommendation: one per candidate,
   plus a daily batch only past three, so a busy week stays readable.
3. **First fill.** On a running office, should Michael ask each member once to propose what
   they already know, so the first drafts arrive in a batch? Or should drafts start only from
   new work? Recommendation: ask once, after the feature ships.
4. **Rules that bind.** Should an approved rule only inform members, or also block an action
   the app can check (for example a quote amount on an email approval)? Recommendation: inform
   only in phases 1 to 3.

## 11. Company foundations and the ontology: separate, linked

Owner asked on 2026-12-06 how Company foundations compares with the ontology, whether the two
can connect or become one, and what else it implies. This section records a second deep
research run (107 agents, 24 sources, 17 claims confirmed and 8 refuted) and what it means for
both designs. Nothing here is decided yet.

### 11.1 What the research says

- **They are two different kinds of thing** (W3C SKOS/OWL note, Keet and Khan 2024, Monfardini
  2023 CQ survey; 3-0). Most foundations answers are facts about this one business: our
  financial year, our ideal customer. The ontology is the vocabulary and rules used to describe
  the business: what an invoice is, and that a project belongs to one customer. Merging them
  would put a filled-in profile and a dictionary in one store.
- **The foundation questions are the bridge** (TOVE, Gruninger and Fox; Keet and Khan;
  3-0). In ontology work, a fixed set of "competency questions" decides what an ontology must
  cover. A scoping question does not need the ontology to hold its answer. So "What is our
  financial year?" can justify a *Financial year* term in the ontology while the answer stays
  in foundations.
- **The bridge only goes part way.** Foundation questions ask about this business, and only
  1.6% of ontology engineers rely on that kind of question alone. Terms the agents propose
  will reach well past the foundation questions.
- **Keep foundations small and always in context, and let agents look up the ontology**
  (Anthropic context engineering, Wedge et al. 2026). Context has diminishing returns. Merging
  a growing ontology into the always-carried foundations would undo the reason foundations is
  short.
- **Don't let the ontology be the only grounding** (A2RAG 2026 and Terrenzi 2026, preprints).
  Turning text into graph links drops conditions and thresholds, and a sparse graph grounds
  agents poorly. Each rule keeps its source wording, and the foundations text stays.
- **Vendors treat an ontology as one context source among several**, with drafts approved by
  a person (Palantir Agent Studio, Microsoft Fabric IQ "proposal-first"). Claims that Microsoft
  deliberately keeps policies apart from its ontology were refuted, so no vendor sets the exact
  boundary.
- **The two approval models clash once linked** (OWASP ASI06, 2026). OWASP warns against
  feeding an agent's own output straight back into trusted memory ("bootstrap poisoning"). It
  asks for provenance, trust levels, and a person checking high-impact memory, not approval of
  every write. A learned foundations answer goes live at once. If it flowed into the ontology,
  an unapproved answer could reach the approved copy, or contradict it.
- **Gaps:** nothing survived on Salesforce, dbt, Atlan, Collibra, OpenMetadata, Glean, Notion,
  HubSpot, Jasper, OpenAI or Anthropic memory, or Zep. The graph evidence is from question-answering
  benchmarks, not business agents. Treating "separate and linked" as best is a synthesis
  of these sources. No source tested it directly.

### 11.2 Proposed split

| | Company foundations | Business ontology |
| --- | --- | --- |
| Holds | Answers about this business: values, rules a job needs, where records live | What business words mean, how they relate, and rules that span terms |
| Example | Financial year: April to March | Financial year: the 12 months our books and targets are counted in |
| Shape | Fixed questions per job, shipped with every install | Grows from what the office learns |
| How agents get it | Always in context, their job's section | Looked up in company knowledge when needed |
| Who makes it live | Owner, or a learned answer with its source (today) | Owner approval only |

**One home for each fact.**
- A value or rule that a foundation question asks for lives only in foundations.
- An ontology item never copies it. It points to the question instead ("value: see
  foundations, Finance 1").
- An ontology rule exists only where no foundation question covers it.

### 11.3 How the two link

- **Scope.** Each foundation question names the term it relies on (financial year, ideal
  customer, invoice). When an approved term is missing, the app seeds a draft for it. That
  draft still goes through the owner's card, like any other.
- **Pointers.** An ontology term can carry `foundation: "<question id>"`. The approved copy
  prints "Our value: Company foundations, Finance 1". It never prints the value itself, so the
  two never drift apart.
- **Duplicate check.** When a rule draft matches a foundation question, the app does not raise
  an ontology card. It treats the draft as a foundations answer (the foundations rules apply),
  and Michael is told once.
- **No bootstrap loop.** A draft whose only evidence is a learned foundations answer counts as
  the member's own observation, never as the owner's. Approving it does not approve the
  foundations answer.
- **Precedence.** Owner-written or owner-approved content in either store beats learned
  content. A learned foundations answer that contradicts an approved ontology item does not go
  live. It becomes a card to Michael, and from him to the owner. Members keep the approved
  wording in the meantime.

### 11.4 What changes for foundations

Decided by the owner, 2026-12-06: **F1 and F2, in ontology phase 1. F3 is not adopted.**

| # | Today | Decided |
| --- | --- | --- |
| F1 | A learned answer goes live at once, if the question is empty and the answer has a source | Unchanged, except for an answer that contradicts an approved ontology item. That one becomes a card to Michael and does not go live; members keep the approved wording meanwhile |
| F2 | Foundations stand alone | Each question names its term, so a proposed term links to its question. The automatic ask for a missing term was dropped on 2026-12-06 (section 13): it skipped the need check and raised "Opening hours" |

Not adopted: **F3**. This option would have marked learned answers to policy questions "learned,
not yet confirmed" until the owner confirmed them. Learned foundations answers stay as the
owner set them on 2026-10-19: live at once, with who, when and where it came from.

### 11.5 Other implications

- **The owner's view.** The two stores should sit side by side in Settings, Memory &
  Knowledge. A foundations answer shows its dictionary term behind an InfoTip, and a term shows
  "Our value" when a foundation answers it.
- **Pulse.** Leave the foundations count as it is. A count of how many foundation terms are
  defined could come later, but it adds a number owners may not read. Not proposed for phase 1.
- **Migration.** There is none. Foundations keeps its file, route and cards. The ontology adds
  its own, and the links are new fields on both.
- **Cost.** Members' context grows by one prompt line, not by the ontology.

## 13. What qualifies: five checks before anything is proposed

On 2026-12-06 the first live card proposed "Opening hours: the days and times the business is open
for customers". The owner asked why that counts as ontology at all, and asked for agents to decide
from research, not from a fixed list of words.

The research was a deep research run: 105 agents, each claim checked by three reviewers.
- **Need sets scope, not completeness** (high confidence). Noy and McGuinness, *Ontology 101*: an
  ontology "should not contain all the possible information about the domain". Gruber: define only
  the terms essential to sharing knowledge. TOVE: competency questions set the scope.
- **Values are not ontology** (medium). An ontology is a vocabulary; facts and values belong in a
  knowledge base, which here is Company foundations.
- **Generic is not the disqualifier; not being needed is** (medium).
- **Terminology research, by analogy** (medium). A real term is used more in its domain than
  elsewhere, and it recurs across the domain's work (Velardi et al. 2001).
- **LLM-drafted ontologies over-generate** (high). Studies found roughly 30 to 50% superfluous
  elements, and precision below recall.
- **People disagree too** (medium). Human agreement on what counts as a term is about 0.59 F1, so
  the owner stays the judge.
- **Worked examples cut noise** (low, one study). **Tools enforce scope in code** (low, vendor docs).

Gaps:
- Nothing verified survived from data governance practice or from SBVR.
- No source shows that filtering improves how well agents work.
- The checks below are a synthesis of the findings; no source tested them.

### 13.1 The checks, in order (members and Michael, in their instructions)

1. **Value or meaning.** A specific time, number, date, amount, name or setting is a value, and it
   goes to Company foundations.
2. **A kind of thing, not one particular thing.** One particular email, message, template, file,
   form, report or system step describes how a piece of work gets done, not what a word means. It
   stays in the member's notes or company knowledge. A kind the business tells apart, such as a
   deposit invoice, can still pass. Added 2026-12-07 (section 13.3).
3. **Need.** Name the recurring task, decision, rule or question that someone would get wrong, or
   could not do, without it. With no need, there is no proposal.
4. **Ours.** If the meaning would read the same in any business, drop it, unless this business uses
   the word differently or more narrowly.
5. **Seen in the work.** It came up in the office's own work, and the proposal cites where.

Worked examples, in the instructions:
- **Out:** Opening hours, Email, and the sign up email the website sends for each new sign up.
- **Invoice:** in only when kinds are told apart, such as a deposit invoice and a final invoice.
- **In, when defined our own way and decisions turn on it:** Qualified lead and Retainer client.
- **Project vs Job:** in when the team uses the two differently.
- **Net 30:** the overdue rule can be a dictionary rule; "30 days" is a value for the foundations.

### 13.2 Enforced in code (`main/ontology.ts`)

- **`need` is required.** A proposal without one is refused, unless the owner's own message is the
  ref; then the owner's words are the need.
- **Quiet drafts.** A draft seen in one piece of work stays quiet. It is not shown to the owner and
  Michael is not told. A second piece of work with a different ref raises it, and so do the
  owner's words. Changes and retirements of approved items wait the same way.
- **The card shows "Needed for".** The owner judges why the team needs the item, not only whether
  the definition is right.
- **Reject takes an optional reason.** The last 10 items the owner turned down, with their reasons,
  ride in every agent's dictionary context as examples of what does not belong.
- **The F2 ask is gone** (see 11.4).


### 13.3 One particular message or step is not a term (2026-12-07)

A live card proposed "New Lead email: the email hello@ receives for each website sign up, carrying
the person's details and their own unsubscribe link". It passed all four checks: not a value, a named
need (how the email list learns of each subscriber), this business's own, and seen in two members'
work. The owner asked why an email belongs in the dictionary at all. It does not: it is one
particular message, and what it carries is a step in a job. The four checks asked whether an item
was a value, but never whether it was a meaning at all, so any specific email, template, file, form
or system step passed. The new second check keeps those out; they stay in the member's notes or
company knowledge. Michael applies the same check.

## 12. Not in scope

- Reading members' private memory to build drafts.
- Auto-approve at any confidence, including for what the owner said.
- An MCP server for the ontology (company knowledge reaches every engine already).
- A graph view, OWL, SHACL, or SKOS/JSON-LD export (phase 4 at the earliest).
- Fine-tuning a model per business.
