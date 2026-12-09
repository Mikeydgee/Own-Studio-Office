/**
 * The business dictionary: the office's ontology (docs/designs/office-ontology.md).
 * Members and Michael draft terms, relationships and rules from what they learn;
 * Michael raises a card for each new one; the owner approves everything; agents
 * read only the approved copy.
 *
 *   member ─(add | refine | change | retire + quote + ref)─► main/ontology.ts (one writer)
 *     drafts ─► Michael ─► Needs you card (kind "ontology") ─► owner decides
 *     approved ─► Business dictionary copy (company knowledge, read only)
 *               └─► each agent's context, beside its foundations
 *
 * Values about this business stay in Company foundations; a term only points to
 * the foundation question that holds its value (section 11).
 * No electron or node imports.
 */

export type OntologyKind = 'term' | 'relation' | 'rule';
export type OntologySource = 'owner' | 'michael' | 'member';
export type DraftOp = 'add' | 'change' | 'retire';

/** What showed an item: who, from where, and their words. */
export interface OntologyEvidence {
  by: string;
  source: OntologySource;
  /** A message id, card id, file path or company knowledge document id. */
  ref: string;
  /** The words that showed it. */
  quote: string;
  /** When the office learned it. */
  at: string;
}

export interface OntologyFields {
  kind: OntologyKind;
  /** A term's name, or a short label for a relationship or rule. */
  name: string;
  /** Terms: what the word means here. */
  definition?: string;
  /** Terms: other words the office uses for it. */
  aliases?: string[];
  /** Terms: one of SEED_TYPES. */
  type?: string;
  /** Terms: the Company foundations question that holds this business's value. */
  foundation?: string;
  /** Relationships: approved term ids. */
  subject?: string;
  verb?: string;
  object?: string;
  /** Relationships: the subject has many of the object (else one). */
  many?: boolean;
  /** Rules: the rule as one plain sentence. */
  text?: string;
  /** Rules: approved term ids it applies to. */
  appliesTo?: string[];
}

export interface OntologyItem extends OntologyFields {
  id: string;
  evidence: OntologyEvidence[];
}

export interface ApprovedItem extends OntologyItem {
  approvedAt: string;
  version: number;
}

export interface DraftItem extends OntologyItem {
  op: DraftOp;
  /** change and retire: the approved item's id. */
  target?: string;
  createdAt: string;
  /** When Michael was told to raise its card (or put it on a daily list). */
  toldAt?: string;
  /** A member's words differ from what the owner approved (B4). */
  conflict?: boolean;
  /** Gate 2: the recurring task, decision, rule or question that needs it. */
  need?: string;
  /** Gate 4: seen in one piece of work only, so no card yet; a second,
   *  separate piece of work (another ref) or the owner's words raise it. */
  quiet?: boolean;
}

export interface PastItem extends OntologyItem {
  approvedAt: string;
  version: number;
  until: string;
  why: 'changed' | 'retired' | 'merged';
}

export interface RejectedItem {
  key: string;
  name: string;
  at: string;
  /** Who proposed it: new evidence from someone else may raise it again. */
  by: string[];
  /** The owner's reason, shown to the team as an example of what does not belong. */
  why?: string;
}

export interface OntologyRecord {
  v: 1;
  approved: ApprovedItem[];
  drafts: DraftItem[];
  history: PastItem[];
  rejected: RejectedItem[];
  /** Candidates waiting for today's list once three were told (open question 2). */
  held: string[];
  /** Local day ("2026-12-06") and how many candidates Michael was told one by one. */
  toldDay?: string;
  toldCount?: number;
  /** Foundation terms Michael was asked to have defined (F2), by question id. */
  wanted: Record<string, string>;
  /** When Michael asked each member once for what it already knows (open question 3). */
  firstFillAt?: string;
  /** Which round of the first fill went out last (main/ontology.ts FIRST_FILL_ROUND). */
  firstFillRound?: number;
  publishedId?: string;
  publishedText?: string;
}

/** What the screen and the cards read. */
export type OntologyView = Pick<OntologyRecord, 'approved' | 'drafts' | 'history'>;

export const ONTOLOGY_TAG = 'ontology';
export const ONTOLOGY_TITLE = 'Business dictionary';
/** Candidates told to Michael one by one each day; the rest wait for one daily list. */
export const ONTOLOGY_SINGLE_PER_DAY = 3;
export const QUOTE_MAX = 200;
export const NEED_MAX = 200;
export const WHY_MAX = 200;
/** How many of the owner's turned down items the team sees as examples. */
export const REJECTED_EXAMPLES = 10;
export const NAME_MAX = 80;
export const DEFINITION_MAX = 300;
export const RULE_MAX = 300;
export const ALIASES_MAX = 8;
/** Above this the agents' context carries names and the copy's id, not the whole copy. */
export const CONTEXT_MAX = 4000;

/** The types a term takes (section 3.2): what the app already knows, so a
 *  member picks one instead of inventing a schema. */
export const SEED_TYPES = [
  'role', 'customer', 'reference', 'deal', 'support case', 'project', 'invoice or bill',
  'supplier', 'stock item', 'booking', 'product or service', 'task', 'money', 'policy', 'other'
] as const;

export function emptyOntology(): OntologyRecord {
  return { v: 1, approved: [], drafts: [], history: [], rejected: [], held: [], wanted: {} };
}

/** One plain line, trimmed and capped. */
export function line(v: unknown, max: number): string {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

/** A name compared as plain lower case letters and digits ("Retainer client" is "retainer client"). */
export function keyOf(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** The key an item is matched on: a term by its name, a rule by its words,
 *  a relationship by its three parts. */
export function itemKey(f: OntologyFields): string {
  if (f.kind === 'rule') return `rule:${keyOf(f.text || f.name)}`;
  if (f.kind === 'relation') return `relation:${f.subject ?? ''}|${keyOf(f.verb ?? '')}|${f.object ?? ''}`;
  return `term:${keyOf(f.name)}`;
}

/** Whether a term answers to this name, by its name or an alias. */
export function termNamed(t: OntologyFields, name: string): boolean {
  if (t.kind !== 'term') return false;
  const k = keyOf(name);
  return !!k && (keyOf(t.name) === k || (t.aliases ?? []).some((a) => keyOf(a) === k));
}

/** Whether two items say the same thing (an add that repeats the approved one). */
export function sameContent(a: OntologyFields, b: OntologyFields): boolean {
  const n = (s?: string): string => keyOf(s ?? '');
  if (a.kind !== b.kind) return false;
  if (a.kind === 'term') return n(a.name) === n(b.name) && (!a.definition || n(a.definition) === n(b.definition));
  if (a.kind === 'rule') return n(a.text) === n(b.text);
  return a.subject === b.subject && n(a.verb) === n(b.verb) && a.object === b.object && !!a.many === !!b.many;
}

const str = (v: unknown): v is string => typeof v === 'string';
const SOURCES: OntologySource[] = ['owner', 'michael', 'member'];
const KINDS: OntologyKind[] = ['term', 'relation', 'rule'];

function cleanEvidence(v: unknown): OntologyEvidence[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((e) => {
    const o = (e && typeof e === 'object' ? e : {}) as Record<string, unknown>;
    if (!str(o.by) || !str(o.ref) || !str(o.quote) || !str(o.at)) return [];
    const source = SOURCES.includes(o.source as OntologySource) ? (o.source as OntologySource) : 'member';
    return [{ by: o.by, source, ref: o.ref, quote: o.quote, at: o.at }];
  });
}

function cleanFields(o: Record<string, unknown>): OntologyFields | null {
  if (!KINDS.includes(o.kind as OntologyKind) || !str(o.name) || !o.name) return null;
  const f: OntologyFields = { kind: o.kind as OntologyKind, name: o.name };
  if (str(o.definition)) f.definition = o.definition;
  if (Array.isArray(o.aliases)) f.aliases = o.aliases.filter(str);
  if (str(o.type)) f.type = o.type;
  if (str(o.foundation)) f.foundation = o.foundation;
  if (str(o.subject)) f.subject = o.subject;
  if (str(o.verb)) f.verb = o.verb;
  if (str(o.object)) f.object = o.object;
  if (typeof o.many === 'boolean') f.many = o.many;
  if (str(o.text)) f.text = o.text;
  if (Array.isArray(o.appliesTo)) f.appliesTo = o.appliesTo.filter(str);
  return f;
}

/** A record as read from disk: anything unreadable dropped, never thrown. */
export function cleanOntology(raw: unknown): OntologyRecord {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out = emptyOntology();
  const items = (v: unknown): Array<Record<string, unknown>> => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
  for (const o of items(r.approved)) {
    const f = cleanFields(o);
    if (f && str(o.id) && str(o.approvedAt)) out.approved.push({ ...f, id: o.id, evidence: cleanEvidence(o.evidence), approvedAt: o.approvedAt, version: typeof o.version === 'number' ? o.version : 1 });
  }
  for (const o of items(r.drafts)) {
    const f = cleanFields(o);
    const op = (['add', 'change', 'retire'] as DraftOp[]).includes(o.op as DraftOp) ? (o.op as DraftOp) : null;
    if (f && op && str(o.id) && str(o.createdAt)) {
      out.drafts.push({ ...f, id: o.id, op, evidence: cleanEvidence(o.evidence), createdAt: o.createdAt,
        ...(str(o.target) ? { target: o.target } : {}), ...(str(o.toldAt) ? { toldAt: o.toldAt } : {}), ...(o.conflict === true ? { conflict: true } : {}),
        ...(str(o.need) ? { need: o.need } : {}), ...(o.quiet === true ? { quiet: true } : {}) });
    }
  }
  for (const o of items(r.history)) {
    const f = cleanFields(o);
    const why = (['changed', 'retired', 'merged'] as const).find((w) => w === o.why);
    if (f && why && str(o.id) && str(o.approvedAt) && str(o.until)) out.history.push({ ...f, id: o.id, evidence: cleanEvidence(o.evidence), approvedAt: o.approvedAt, version: typeof o.version === 'number' ? o.version : 1, until: o.until, why });
  }
  for (const o of items(r.rejected)) {
    if (str(o.key) && str(o.name) && str(o.at)) out.rejected.push({ key: o.key, name: o.name, at: o.at, by: Array.isArray(o.by) ? o.by.filter(str) : [], ...(str(o.why) ? { why: o.why } : {}) });
  }
  if (Array.isArray(r.held)) out.held = r.held.filter(str);
  if (str(r.toldDay)) out.toldDay = r.toldDay;
  if (typeof r.toldCount === 'number') out.toldCount = r.toldCount;
  if (r.wanted && typeof r.wanted === 'object') for (const [k, v] of Object.entries(r.wanted as Record<string, unknown>)) if (str(v)) out.wanted[k] = v;
  if (str(r.firstFillAt)) out.firstFillAt = r.firstFillAt;
  if (typeof r.firstFillRound === 'number') out.firstFillRound = r.firstFillRound;
  if (str(r.publishedId)) out.publishedId = r.publishedId;
  if (str(r.publishedText)) out.publishedText = r.publishedText;
  return out;
}

/** A term's name by id, for relationships and rules. */
function termName(items: Array<{ id: string; name: string }>, id: string | undefined): string {
  const t = items.find((x) => x.id === id);
  return t ? t.name : (id ?? '');
}

/** A relationship as a plain sentence: "A project belongs to one customer." */
export function relationSentence(r: OntologyFields, terms: Array<OntologyFields & { id: string }>): string {
  const s = termName(terms, r.subject);
  const o = termName(terms, r.object);
  return `${s} ${r.verb ?? ''} ${r.many ? 'many' : 'one'} ${o}`.replace(/\s+/g, ' ').trim();
}

/** What an item says, in one line, for cards, Michael's notes and the copy. */
export function itemLine(f: OntologyFields, terms: Array<OntologyFields & { id: string }>): string {
  if (f.kind === 'term') return `${f.name}${f.definition ? `: ${f.definition}` : ''}`;
  if (f.kind === 'rule') return f.text || f.name;
  return relationSentence(f, terms);
}

/** The approved copy agents read: plain Markdown, so every engine can use it
 *  with no new tool. A term a foundation question answers points to it,
 *  never repeating the value. `questionText` names a foundation question. */
export function renderOntology(rec: Pick<OntologyRecord, 'approved'>, questionText: (id: string) => string | undefined = () => undefined): string {
  const terms = rec.approved.filter((i) => i.kind === 'term').sort((a, b) => a.name.localeCompare(b.name));
  const relations = rec.approved.filter((i) => i.kind === 'relation');
  const rules = rec.approved.filter((i) => i.kind === 'rule');
  const out = [`# ${ONTOLOGY_TITLE}`, '', 'What words mean in this business and the rules that hold, as the owner approved them. Our own values (such as our financial year) are in Company foundations.'];
  if (terms.length) {
    out.push('', '## Terms');
    for (const t of terms) {
      const q = t.foundation ? questionText(t.foundation) : undefined;
      const bits = [`- **${t.name}**${t.type ? ` (${t.type})` : ''}.`];
      if (t.definition) bits.push(`${t.definition.replace(/\.$/, '')}.`);
      if (t.aliases?.length) bits.push(`Also: ${t.aliases.join(', ')}.`);
      if (q) bits.push(`Our value: Company foundations, "${q}".`);
      out.push(bits.join(' '));
    }
  }
  if (relations.length) {
    out.push('', '## Relationships');
    for (const r of relations) out.push(`- ${relationSentence(r, rec.approved)}.`);
  }
  if (rules.length) {
    out.push('', '## Rules');
    for (const r of rules) out.push(`- ${(r.text || r.name).replace(/\.$/, '')}.`);
  }
  if (!terms.length && !relations.length && !rules.length) out.push('', 'Nothing approved yet.');
  return out.join('\n');
}

/** What every agent carries (beside its foundations): the whole copy while it
 *  is short, else the term names and how to read the copy. Null while nothing
 *  is approved. */
export function ontologyContext(rec: Pick<OntologyRecord, 'approved' | 'publishedId'> & Partial<Pick<OntologyRecord, 'rejected'>>, questionText?: (id: string) => string | undefined): string | null {
  const turned = rejectedExamples(rec.rejected ?? []);
  if (!rec.approved.length) return turned ? `BUSINESS DICTIONARY. Nothing is approved yet.\n\n${turned}` : null;
  const head = 'BUSINESS DICTIONARY. The owner approved these meanings and rules. Use these words as defined here and follow the rules, above your own notes. When your work shows something missing or wrong, send it to "ontology" (see your instructions); never work from your own version.';
  const doc = renderOntology(rec, questionText);
  const tail = turned ? `\n\n${turned}` : '';
  if (head.length + doc.length + tail.length <= CONTEXT_MAX) return `${head}\n\n${doc}${tail}`;
  const names = rec.approved.filter((i) => i.kind === 'term').map((t) => t.name).sort((a, b) => a.localeCompare(b));
  const rules = rec.approved.filter((i) => i.kind === 'rule').length;
  const relations = rec.approved.filter((i) => i.kind === 'relation').length;
  // The names too stay within the budget; the rest are in the copy (ship review).
  const shown: string[] = [];
  let room = CONTEXT_MAX - head.length - tail.length - 400;
  for (const n of names) { if (n.length + 2 > room) break; shown.push(n); room -= n.length + 2; }
  const more = names.length - shown.length;
  return `${head}\n\nTerms: ${shown.join(', ')}${more ? `, and ${more} more in the copy` : ''}. Also ${rules} rules and ${relations} relationships.${rec.publishedId ? ` Read the whole copy with get ${rec.publishedId} in company knowledge before work that depends on a term's meaning or a rule.` : ''}${tail}`;
}

/** The owner's latest turned down items, as examples of what does not belong
 *  (worked examples cut noise: docs/designs/office-ontology.md, section 13). */
export function rejectedExamples(rejected: RejectedItem[]): string | null {
  const last = [...rejected].sort((a, b) => b.at.localeCompare(a.at)).slice(0, REJECTED_EXAMPLES);
  if (!last.length) return null;
  return `Turned down by the owner (do not propose these or anything like them again): ${last.map((r) => `${r.name}${r.why ? ` (${r.why.replace(/\.$/, '')})` : ''}`).join('; ')}.`;
}

/** Whether a company knowledge document is the dictionary's own copy (read only in Settings). */
export function isOntologyDoc(d: { tags?: unknown }): boolean {
  return Array.isArray(d.tags) && d.tags.includes(ONTOLOGY_TAG);
}

/** A card's ontology ask: the candidate ids it decides (one, or a daily list). */
export function ontologyAsk(e: { kind?: unknown; ontology?: unknown } | null | undefined): string[] | null {
  if (!e || e.kind !== 'ontology') return null;
  const ids = Array.isArray(e.ontology) ? e.ontology.filter(str) : str(e.ontology) ? [e.ontology] : [];
  return ids.length ? ids : null;
}

/** The local day of a time, for the daily count ("2026-12-06"). */
export function localDay(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The items a dictionary card shows (owner, 2026-12-08: a daily list of 15
 *  was a lot to face): those on its page still to decide, in place, then the
 *  next still to decide after the page, coming back round, up to `size`. A
 *  decided item leaves at once: nothing more can be done with it. */
export function cardPage(ids: string[], page: string[], pending: string[], size: number): string[] {
  const kept = page.filter((id) => pending.includes(id));
  return [...kept, ...skipAheadPage(ids, page, pending, size - kept.length)];
}

/** Next on a dictionary card: the following items still to decide, after the
 *  ones shown, coming back round to any skipped before them. */
export function skipAheadPage(ids: string[], shown: string[], pending: string[], size: number): string[] {
  const later = pending.filter((id) => !shown.includes(id));
  const last = Math.max(-1, ...shown.map((id) => ids.indexOf(id)));
  return [...later.filter((id) => ids.indexOf(id) > last), ...later.filter((id) => ids.indexOf(id) < last)].slice(0, size);
}
