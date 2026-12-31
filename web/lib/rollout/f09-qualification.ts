import { addDays, isIsoDate, isIsoDateTime, safeText, sha256 } from './shared.ts';

export type FactKey = 'propertyType' | 'service' | 'rooms' | 'location' | 'budget' | 'timing' | 'plans' | 'contactPreference';
export type FactStatus = 'confirmed' | 'missing' | 'ambiguous' | 'declined';
export type QualificationFit = 'match' | 'clarification' | 'conflict' | 'manual';

export interface QualificationFact {
  key: FactKey;
  value: string | null;
  status: FactStatus;
  evidence: string | null;
  numeric?: { minPence?: number; maxPence?: number; targetDate?: string } | null;
}

export interface QualificationPolicy {
  id?: string;
  version?: string | number;
  service?: string;
  services?: string[];
  areas?: string[];
  excludedPostcodes?: string[];
  minSpendPence?: number;
  minLeadDays?: number;
  available?: boolean;
  published?: boolean;
}

export interface QualificationEnquiry {
  brief?: string | null;
  enquiry_type?: string | null;
  property_type?: string | null;
  rooms?: string[] | string | null;
  location?: string | null;
  postcode?: string | null;
  budget?: string | number | null;
  budget_pence?: number | null;
  timing?: string | null;
  target_date?: string | null;
  plans?: string | boolean | null;
  contact_preference?: string | null;
  received_at?: string | null;
}

export interface QualificationContext {
  enquiry?: QualificationEnquiry | null;
  rawText?: string | null;
  policy?: QualificationPolicy | null;
  policyVersion?: string | number | null;
  previous?: Partial<QualificationRecord> | null;
  override?: { reason: string; fit?: QualificationFit; by?: string } | null;
  today?: string;
}

export interface QualificationRecord {
  id: string;
  enquiryId: string;
  sourceVersion: string;
  policyId: string | null;
  policyVersion: string | number | null;
  facts: QualificationFact[];
  evidenceRefs: Array<{ key: FactKey; quote: string }>;
  missingKeys: FactKey[];
  ambiguousKeys: FactKey[];
  declinedKeys: FactKey[];
  fit: QualificationFit;
  effectiveFit: QualificationFit;
  recommendation: 'consultation' | 'clarification' | 'owner_review' | 'manual_review';
  reasons: string[];
  questions: string[];
  overrideReason: string | null;
  overridden: boolean;
  routeToOwner: boolean;
  slaUnchanged: true;
  growthLeadAction: 'none';
  sourceHash: string;
  duplicate: boolean;
  policyUnavailable: boolean;
}

export interface QualificationResult extends QualificationRecord {
  ok: boolean;
  blocked?: string;
}

const factKeys: FactKey[] = ['propertyType', 'service', 'rooms', 'location', 'budget', 'timing', 'plans', 'contactPreference'];
const declinedPattern = /\b(prefer not to say|rather not say|decline[ds]?|not comfortable sharing|won't share|will not share|no comment)\b/i;
const ambiguousPattern = /\b(maybe|perhaps|not sure|unsure|roughly|approximately|about|around|circa|flexible|tbc|to be confirmed|depends)\b/i;

function findQuote(text: string, pattern: RegExp): string | null {
  const match = pattern.exec(text);
  if (!match) return null;
  const start = Math.max(0, match.index - 30);
  const end = Math.min(text.length, match.index + match[0].length + 40);
  return text.slice(start, end).trim();
}

function sentenceFor(text: string, index: number): string {
  const before = Math.max(text.lastIndexOf('.', index), text.lastIndexOf('!', index), text.lastIndexOf('?', index), text.lastIndexOf('\n', index));
  const afterCandidates = [text.indexOf('.', index), text.indexOf('!', index), text.indexOf('?', index), text.indexOf('\n', index)]
    .filter((value) => value >= 0);
  const end = afterCandidates.length ? Math.min(...afterCandidates) + 1 : text.length;
  return text.slice(before + 1, end).trim().slice(0, 240);
}

function moneyPounds(value: string): { minPence: number; maxPence: number } | null {
  const cleaned = value.replace(/,/g, '');
  const values = [...cleaned.matchAll(/£?\s?(\d+(?:\.\d{1,2})?)\s?([kKmM])?/g)].map((match) => {
    const base = Number(match[1]);
    const multiplier = match[2]?.toLowerCase() === 'k' ? 1000 : match[2]?.toLowerCase() === 'm' ? 1_000_000 : 1;
    return Number.isFinite(base) ? Math.round(base * multiplier * 100) : null;
  }).filter((item): item is number => item !== null && item > 0);
  if (!values.length) return null;
  return { minPence: Math.min(...values), maxPence: Math.max(...values) };
}

function parseExplicitBudget(value: string | number | null | undefined, budgetPence: number | null | undefined, text: string): QualificationFact {
  if (Number.isSafeInteger(budgetPence) && budgetPence! > 0) {
    return { key: 'budget', value: `£${(budgetPence! / 100).toLocaleString('en-GB')}`, status: 'confirmed', evidence: `budget_pence: ${budgetPence}`, numeric: { minPence: budgetPence!, maxPence: budgetPence! } };
  }
  const raw = typeof value === 'number' ? String(value) : value;
  if (raw && safeText(raw, 200)) {
    if (declinedPattern.test(raw)) return { key: 'budget', value: raw, status: 'declined', evidence: raw.slice(0, 200) };
    const parsed = moneyPounds(raw);
    if (parsed) {
      const status = ambiguousPattern.test(raw) || parsed.maxPence > parsed.minPence ? 'ambiguous' : 'confirmed';
      return { key: 'budget', value: raw, status, evidence: raw.slice(0, 200), numeric: parsed };
    }
    return { key: 'budget', value: raw, status: 'ambiguous', evidence: raw.slice(0, 200) };
  }
  const budgetMatch = /(?:budget|spend|invest(?:ment)?|up to|around|about|between|£)[^.\n]{0,60}(?:£\s?\d[\d,.]*\s?[kKmM]?)/i.exec(text);
  if (budgetMatch) {
    const quote = sentenceFor(text, budgetMatch.index);
    if (declinedPattern.test(quote)) return { key: 'budget', value: 'declined', status: 'declined', evidence: quote };
    const parsed = moneyPounds(budgetMatch[0]);
    if (!parsed) return { key: 'budget', value: quote, status: 'ambiguous', evidence: quote };
    const status = ambiguousPattern.test(quote) || parsed.maxPence > parsed.minPence ? 'ambiguous' : 'confirmed';
    return { key: 'budget', value: budgetMatch[0].trim(), status, evidence: quote, numeric: parsed };
  }
  if (declinedPattern.test(text)) {
    const idx = declinedPattern.exec(text)!.index;
    return { key: 'budget', value: 'declined', status: 'declined', evidence: sentenceFor(text, idx) };
  }
  return { key: 'budget', value: null, status: 'missing', evidence: null };
}

function structuredOrText(
  key: FactKey, structured: string | null | undefined, text: string, pattern: RegExp, extract: (match: RegExpExecArray) => string
): QualificationFact {
  if (structured && safeText(structured, 300)) {
    if (declinedPattern.test(structured)) return { key, value: structured, status: 'declined', evidence: structured.slice(0, 200) };
    return { key, value: structured, status: ambiguousPattern.test(structured) ? 'ambiguous' : 'confirmed', evidence: structured.slice(0, 200) };
  }
  const match = pattern.exec(text);
  if (match) {
    const quote = sentenceFor(text, match.index);
    if (declinedPattern.test(quote)) return { key, value: 'declined', status: 'declined', evidence: quote };
    return { key, value: extract(match), status: ambiguousPattern.test(quote) ? 'ambiguous' : 'confirmed', evidence: quote };
  }
  if (declinedPattern.test(text)) {
    const idx = declinedPattern.exec(text)!.index;
    return { key, value: 'declined', status: 'declined', evidence: sentenceFor(text, idx) };
  }
  return { key, value: null, status: 'missing', evidence: null };
}

function extractRooms(enquiry: QualificationEnquiry, text: string): QualificationFact {
  if (Array.isArray(enquiry.rooms) && enquiry.rooms.length) {
    return { key: 'rooms', value: enquiry.rooms.join(', '), status: 'confirmed', evidence: `rooms: ${enquiry.rooms.join(', ')}` };
  }
  if (typeof enquiry.rooms === 'string' && enquiry.rooms.trim()) {
    if (declinedPattern.test(enquiry.rooms)) return { key: 'rooms', value: enquiry.rooms, status: 'declined', evidence: enquiry.rooms };
    return { key: 'rooms', value: enquiry.rooms, status: ambiguousPattern.test(enquiry.rooms) ? 'ambiguous' : 'confirmed', evidence: enquiry.rooms };
  }
  const roomPattern = /\b(kitchen|living room|lounge|dining room|bedroom|master bedroom|bathroom|hallway|office|study|loft|nursery|utility room|garage|garden|open plan)\b/gi;
  const matches = [...text.matchAll(roomPattern)].map((match) => match[1].toLowerCase());
  if (matches.length) {
    const first = roomPattern.exec(text);
    const quote = first ? sentenceFor(text, first.index) : text.slice(0, 200);
    return { key: 'rooms', value: [...new Set(matches)].join(', '), status: ambiguousPattern.test(quote) ? 'ambiguous' : 'confirmed', evidence: quote };
  }
  if (declinedPattern.test(text)) {
    const idx = declinedPattern.exec(text)!.index;
    return { key: 'rooms', value: 'declined', status: 'declined', evidence: sentenceFor(text, idx) };
  }
  return { key: 'rooms', value: null, status: 'missing', evidence: null };
}

function extractPlans(enquiry: QualificationEnquiry, text: string): QualificationFact {
  if (typeof enquiry.plans === 'boolean') {
    return { key: 'plans', value: enquiry.plans ? 'Plans available' : 'No plans yet', status: 'confirmed', evidence: `plans: ${enquiry.plans}` };
  }
  if (typeof enquiry.plans === 'string' && enquiry.plans.trim()) {
    if (declinedPattern.test(enquiry.plans)) return { key: 'plans', value: enquiry.plans, status: 'declined', evidence: enquiry.plans };
    return { key: 'plans', value: enquiry.plans, status: ambiguousPattern.test(enquiry.plans) ? 'ambiguous' : 'confirmed', evidence: enquiry.plans };
  }
  if (/\b(no plans|don't have plans|do not have plans|no drawings|without plans)\b/i.test(text)) {
    const match = /\b(no plans|don't have plans|do not have plans|no drawings|without plans)\b/i.exec(text)!;
    return { key: 'plans', value: 'No plans yet', status: 'confirmed', evidence: sentenceFor(text, match.index) };
  }
  if (/\b(plans|floor plan|floorplan|drawings|architect drawings|measurements)\b/i.test(text)) {
    const match = /\b(plans|floor plan|floorplan|drawings|architect drawings|measurements)\b/i.exec(text)!;
    const quote = sentenceFor(text, match.index);
    return { key: 'plans', value: match[0].toLowerCase(), status: ambiguousPattern.test(quote) ? 'ambiguous' : 'confirmed', evidence: quote };
  }
  if (declinedPattern.test(text)) {
    const match = declinedPattern.exec(text)!;
    return { key: 'plans', value: 'declined', status: 'declined', evidence: sentenceFor(text, match.index) };
  }
  return { key: 'plans', value: null, status: 'missing', evidence: null };
}

function parseTimingDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const iso = value.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (iso && isIsoDate(iso[1])) return iso[1];
  const dayMonth = value.match(/\b(\d{1,2})\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(20\d{2})\b/i);
  const months = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  if (dayMonth) {
    const month = String(months.indexOf(dayMonth[2].toLowerCase()) + 1).padStart(2, '0');
    const date = `${dayMonth[3]}-${month}-${dayMonth[1].padStart(2, '0')}`;
    if (isIsoDate(date)) return date;
  }
  const monthYear = value.match(/\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(20\d{2})\b/i);
  if (monthYear) {
    const month = String(months.indexOf(monthYear[1].toLowerCase()) + 1).padStart(2, '0');
    return `${monthYear[2]}-${month}-15`;
  }
  return null;
}

function extractFacts(enquiry: QualificationEnquiry, text: string): QualificationFact[] {
  const property = structuredOrText('propertyType', enquiry.property_type, text,
    /\b(house|flat|apartment|maisonette|bungalow|loft|commercial|office|retail|restaurant|cafe|studio|terrace|semi-detached|detached)\b/i, (match) => match[1].toLowerCase());
  const service = structuredOrText('service', enquiry.enquiry_type, text,
    /\b(eDesign|full design|interior design|design consultation|consultation|site visit|commercial design|home design|styling|3d visuali[sz]ation|renovation)\b/i, (match) => match[1].toLowerCase());
  const rooms = extractRooms(enquiry, text);
  const locationStructured = enquiry.location ?? enquiry.postcode ?? null;
  const location = structuredOrText('location', locationStructured, text,
    /\b([A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}|Nottingham|Derby|Leicester|Sheffield|Birmingham|London|Manchester|Leeds|Bristol)\b/i, (match) => match[1]);
  const budget = parseExplicitBudget(enquiry.budget ?? null, enquiry.budget_pence ?? null, text);
  const timingRaw = enquiry.timing ?? enquiry.target_date ?? null;
  let timing = structuredOrText('timing', timingRaw ? String(timingRaw) : null, text,
    /\b(20\d{2}-\d{2}-\d{2}|\d{1,2}\s+(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+20\d{2}|(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+20\d{2}|as soon as possible|asap|next spring|next summer|next year)\b/i,
    (match) => match[1]);
  const targetDate = parseTimingDate(timing.value ?? timingRaw ?? null) ?? (isIsoDate(enquiry.target_date ?? '') ? enquiry.target_date! : null);
  if (timing.status !== 'missing') timing = { ...timing, numeric: { ...(timing.numeric ?? {}), ...(targetDate ? { targetDate } : {}) } };
  const plans = extractPlans(enquiry, text);
  const contactPreference = structuredOrText('contactPreference', enquiry.contact_preference, text,
    /\b(email|phone|telephone|video call|video|whatsapp|in person|site visit|consultation)\b/i, (match) => match[1].toLowerCase());
  return [property, service, rooms, location, budget, timing, plans, contactPreference];
}

function serviceAllowed(service: string | null, policy: QualificationPolicy): boolean {
  if (!policy.service && !policy.services?.length) return true;
  if (!service) return true;
  const requested = service.toLowerCase();
  const allowed = [policy.service, ...(policy.services ?? [])].filter(Boolean).map((value) => String(value).toLowerCase());
  return allowed.some((item) => item.includes(requested) || requested.includes(item));
}

function questionFor(key: FactKey, fact: QualificationFact): string | null {
  if (fact.status === 'declined' || fact.status === 'confirmed') return null;
  const prefix = fact.status === 'ambiguous' ? 'Could you confirm' : 'Could you tell us';
  const prompts: Record<FactKey, string> = {
    rooms: `${prefix} which rooms are in scope?`,
    service: `${prefix} which service you are looking for?`,
    propertyType: `${prefix} what type of property it is?`,
    plans: `${prefix} whether you already have floor plans or drawings?`,
    timing: `${prefix} your ideal start or completion timing?`,
    location: `${prefix} the project location or postcode?`,
    budget: `${prefix} the budget range you have in mind?`,
    contactPreference: `${prefix} how you prefer to be contacted?`
  };
  return prompts[key] ?? null;
}

/**
 * qualify(enquiryId, inputVersion, policyId, context)
 * Deterministic checklist and policy match. Never rejects a lead and never uses
 * a postcode alone to infer ability to pay.
 */
export function qualify(
  enquiryId: string,
  inputVersion: string | number,
  policyId: string | number | null | undefined,
  context: QualificationContext = {}
): QualificationResult {
  const cleanId = safeText(enquiryId, 120);
  const version = String(inputVersion ?? '').trim();
  const base = {
    id: sha256({ enquiryId: cleanId, inputVersion: version, policyId: policyId ?? null }).slice(0, 24),
    enquiryId: cleanId ?? '', sourceVersion: version, policyId: policyId === null || policyId === undefined ? null : String(policyId),
    policyVersion: context.policy?.version ?? context.policyVersion ?? null,
    facts: [] as QualificationFact[], evidenceRefs: [] as Array<{ key: FactKey; quote: string }>,
    missingKeys: [] as FactKey[], ambiguousKeys: [] as FactKey[], declinedKeys: [] as FactKey[],
    fit: 'manual' as QualificationFit, effectiveFit: 'manual' as QualificationFit,
    recommendation: 'manual_review' as QualificationRecord['recommendation'], reasons: [] as string[],
    questions: [] as string[], overrideReason: null as string | null, overridden: false,
    routeToOwner: false, slaUnchanged: true as const, growthLeadAction: 'none' as const,
    sourceHash: '', duplicate: false, policyUnavailable: true
  };
  if (!cleanId) return { ok: false, blocked: 'enquiry_invalid', ...base };
  if (!version) return { ok: false, blocked: 'input_version_invalid', ...base };

  const previous = context.previous ?? null;
  const sameSource = previous && previous.enquiryId === cleanId && previous.sourceVersion === version && (previous.policyId ?? null) === base.policyId;
  if (sameSource && previous.facts) {
    const facts = previous.facts as QualificationFact[];
    return {
      ok: true, ...base,
      ...previous,
      id: previous.id ?? base.id,
      facts,
      duplicate: true,
      policyUnavailable: Boolean(previous.policyUnavailable)
    } as QualificationResult;
  }

  const enquiry = context.enquiry ?? {};
  const text = [enquiry.brief ?? '', context.rawText ?? ''].filter(Boolean).join('\n').slice(0, 6000);
  if (safeText(text, 6000) === null && !Object.keys(enquiry).length) {
    return { ok: false, blocked: 'enquiry_missing', ...base };
  }
  const facts = extractFacts(enquiry, text);
  const factByKey = Object.fromEntries(facts.map((fact) => [fact.key, fact])) as Record<FactKey, QualificationFact>;
  const missingKeys = facts.filter((fact) => fact.status === 'missing').map((fact) => fact.key);
  const ambiguousKeys = facts.filter((fact) => fact.status === 'ambiguous').map((fact) => fact.key);
  const declinedKeys = facts.filter((fact) => fact.status === 'declined').map((fact) => fact.key);
  const evidenceRefs = facts.filter((fact) => fact.evidence).map((fact) => ({ key: fact.key, quote: fact.evidence!.slice(0, 240) }));
  const policy = context.policy ?? null;
  const policyUnavailable = !policy || policy.published === false;
  const reasons: string[] = [];
  let fit: QualificationFit = 'match';
  let recommendation: QualificationRecord['recommendation'] = 'consultation';

  if (policyUnavailable) {
    fit = 'manual';
    recommendation = 'manual_review';
    reasons.push(policy ? 'policy_not_published' : 'policy_unavailable');
  } else {
    const currentPolicy = policy!;
    let conflict = false;
    if (currentPolicy.available === false) {
      conflict = true;
      reasons.push('capacity_unavailable');
    }
    const service = factByKey.service.value;
    if (service && !serviceAllowed(service, currentPolicy)) {
      conflict = true;
      reasons.push('service_not_offered');
    }
    const location = factByKey.location;
    if (location.status === 'confirmed' && location.value) {
      const postcode = (enquiry.postcode ?? '') || location.value;
      const upperPostcode = postcode.toUpperCase().replace(/\s+/g, '');
      if (currentPolicy.excludedPostcodes?.some((item) => upperPostcode.startsWith(item.toUpperCase().replace(/\s+/g, '')))) {
        conflict = true;
        reasons.push('out_of_area');
      } else if (currentPolicy.areas?.length) {
        const haystack = `${location.value} ${postcode}`.toLowerCase();
        if (!currentPolicy.areas.some((area) => haystack.includes(area.toLowerCase()))) {
          conflict = true;
          reasons.push('out_of_area');
        }
      }
    }
    const budget = factByKey.budget;
    if (typeof currentPolicy.minSpendPence === 'number' && currentPolicy.minSpendPence > 0) {
      if (budget.status === 'confirmed' && budget.numeric?.maxPence !== undefined) {
        if (budget.numeric.maxPence < currentPolicy.minSpendPence) {
          conflict = true;
          reasons.push('below_minimum_spend');
        }
      } else if (budget.status === 'missing' || budget.status === 'ambiguous') {
        reasons.push('budget_needs_clarification');
      }
      // A postcode or location never substitutes for a budget or inferred wealth.
    }
    const timing = factByKey.timing;
    if (typeof currentPolicy.minLeadDays === 'number' && currentPolicy.minLeadDays > 0) {
      const targetDate = timing.numeric?.targetDate;
      if (targetDate) {
        const today = isIsoDate(context.today) ? context.today! : new Date().toISOString().slice(0, 10);
        const earliest = addDays(today, currentPolicy.minLeadDays);
        if (targetDate < earliest) {
          conflict = true;
          reasons.push('lead_time_short');
        }
      } else if (timing.status === 'missing' || timing.status === 'ambiguous') {
        reasons.push('timing_needs_clarification');
      }
    }
    const clarificationKeys: FactKey[] = ['rooms', 'service', 'propertyType', 'plans', 'location', 'budget', 'timing'];
    const missingScope = ['rooms', 'service', 'propertyType', 'plans'].some((key) => factByKey[key as FactKey].status === 'missing' || factByKey[key as FactKey].status === 'ambiguous');
    if (!conflict && missingScope) {
      clarificationKeys.forEach((key) => {
        if ((factByKey[key].status === 'missing' || factByKey[key].status === 'ambiguous') && !reasons.includes(`${key}_needs_clarification`)) reasons.push(`${key}_needs_clarification`);
      });
    }
    const needsClarification = missingKeywords(factByKey, ['rooms', 'service', 'propertyType', 'plans', 'location', 'budget', 'timing']) || reasons.some((reason) => reason.endsWith('_needs_clarification'));
    if (conflict) {
      fit = 'conflict';
      recommendation = 'owner_review';
    } else if (needsClarification) {
      fit = 'clarification';
      recommendation = 'clarification';
    } else {
      fit = 'match';
      recommendation = 'consultation';
    }
    if (fit === 'match') reasons.push('matches_published_policy');
  }

  const order: FactKey[] = ['rooms', 'service', 'propertyType', 'plans', 'timing', 'location', 'budget', 'contactPreference'];
  const questions = order
    .map((key) => questionFor(key, factByKey[key]))
    .filter((question): question is string => Boolean(question))
    .slice(0, 3);

  const previousOverrideReason = safeText(previous?.overrideReason, 400);
  const overrideReason = safeText(context.override?.reason, 400) ?? previousOverrideReason;
  const overrideFit = context.override?.fit ?? previous?.effectiveFit ?? previous?.fit;
  const overridden = Boolean(overrideReason && overrideFit);
  const effectiveFit = overridden ? overrideFit! : fit;
  const overrideRecommendation = effectiveFit === 'match' ? 'consultation'
    : effectiveFit === 'conflict' ? 'owner_review' : effectiveFit === 'manual' ? 'manual_review' : 'clarification';
  const sourceHash = sha256({ enquiryId: cleanId, version, policyId: base.policyId, facts });
  return {
    ok: true,
    ...base,
    facts,
    evidenceRefs,
    missingKeys,
    ambiguousKeys,
    declinedKeys,
    fit,
    effectiveFit,
    recommendation: overridden ? overrideRecommendation : recommendation,
    reasons: [...new Set(reasons)],
    questions,
    overrideReason,
    overridden,
    routeToOwner: effectiveFit === 'conflict',
    sourceHash
  };
}

function missingKeywords(facts: Record<FactKey, QualificationFact>, keys: FactKey[]): boolean {
  return keys.some((key) => facts[key].status === 'missing' || facts[key].status === 'ambiguous');
}

export function qualificationSummary(record: QualificationRecord): string {
  if (record.effectiveFit === 'match') return 'Service match: suggest a consultation. Ask any remaining questions before promising a slot or fee.';
  if (record.effectiveFit === 'clarification') return `Clarification needed (${record.questions.length} question${record.questions.length === 1 ? '' : 's'}). Keep the reply deadline unchanged.`;
  if (record.effectiveFit === 'conflict') return `John needs to resolve this lead (${record.reasons.join(', ')}). Do not reject automatically.`;
  return 'Manual checklist mode: policy or capacity is unavailable. Keep the original enquiry and SLA unchanged.';
}
