import { safeText, sha256, uniqueBy } from './shared.ts';

export type ScopeDisposition = 'in_scope' | 'possible_extra' | 'unclear' | 'non_chargeable';

export interface ScopeItem {
  kind?: 'room' | 'deliverable' | 'revision' | 'other' | string;
  value?: string;
  name?: string;
  room?: string;
  confidence?: number;
  evidenceRef?: string | null;
}

export interface ScopeAddendum {
  id?: string;
  ref?: string;
  accepted?: boolean;
  rooms?: string[];
  deliverables?: string[];
  revisionAllowance?: number;
  revisionAllowanceDelta?: number;
  clauseRefs?: string[];
}

export interface ScopeBaseline {
  id?: string;
  projectId?: string;
  version: number;
  locked?: boolean;
  quoteRef?: string | null;
  rooms?: string[];
  deliverables?: string[];
  revisionAllowance?: number;
  drawings?: string[];
  exclusions?: string[];
  addenda?: ScopeAddendum[];
  terms?: string | null;
}

export interface RevisionRound {
  revisionId?: string;
  id?: string;
  kind?: 'revision' | 'message' | string;
  accepted?: boolean;
  sourceRef?: string;
  baselineVersion?: number;
}

export interface ScopeRequest {
  text?: string;
  items?: ScopeItem[];
  rooms?: string[];
  deliverables?: string[];
  revisionId?: string;
  isRevision?: boolean;
  revisionRound?: string;
  isStudioError?: boolean;
  correction?: boolean;
  sourceRef?: string;
  confidence?: number;
  amountPence?: number | null;
}

export interface ScopeSignal {
  id?: string;
  sourceRef: string;
  baselineVersion: number;
  groupKey: string;
  clauseRefs: string[];
  proposedDelta: {
    newRooms: string[];
    extraDeliverables: string[];
    revisionRoundsConsumed: number;
    revisionRoundsRequested: number;
    revisionAllowance: number;
    affectedWork: string[];
  };
  disposition: ScopeDisposition;
  evidenceRefs: string[];
  estimatedImpactPence: number | null;
  requiresOwnerConfirmation: boolean;
  proposedHold: boolean;
  holdWork: boolean;
  revision: number;
  createdAt?: string;
}

export interface AssessChangeContext {
  baseline?: ScopeBaseline | null;
  request?: ScopeRequest | null;
  rounds?: RevisionRound[];
  existing?: ScopeSignal[];
  addenda?: ScopeAddendum[];
  aiCandidates?: ScopeItem[];
  now?: string;
  holdConfirmed?: boolean;
  confirmHold?: boolean;
  actor?: { uid?: string; owner?: boolean; role?: string | null; enabled?: boolean } | null;
}

export interface AssessChangeResult {
  ok: boolean;
  outcome: 'assessed' | 'grouped' | 'replayed' | 'blocked';
  code?: string;
  signal: ScopeSignal | null;
  signals: ScopeSignal[];
  effectiveBaseline?: ScopeBaseline;
  acceptedAddenda?: string[];
  events?: string[];
}

const norm = (value: unknown): string =>
  typeof value === 'string' ? value.trim().toLowerCase().replace(/\s+/g, ' ') : '';

const clean = (values: unknown): string[] =>
  uniqueBy((Array.isArray(values) ? values : [])
    .map((value) => (typeof value === 'string' ? value.trim() : ''))
    .filter(Boolean), (value) => norm(value));

const itemKind = (item: ScopeItem): 'room' | 'deliverable' | 'revision' | 'other' => {
  if (item.kind === 'room' || item.kind === 'deliverable' || item.kind === 'revision') return item.kind;
  if (item.kind === 'other') return 'other';
  const value = norm(item.value ?? item.name);
  if (/\brevision\b|\bround\b|\bamend/.test(value)) return 'revision';
  return 'other';
};

const itemValue = (item: ScopeItem): string =>
  safeText(item.value ?? item.name, 180) ?? '';

const uniqueRounds = (rounds: RevisionRound[]): RevisionRound[] => {
  const accepted = rounds.filter((round) => round && round.accepted !== false && round.kind !== 'message');
  return uniqueBy(accepted, (round) => norm(round.revisionId ?? round.id ?? round.sourceRef ?? '')
    || sha256(round));
};

function applyAddenda(baseline: ScopeBaseline, context: AssessChangeContext) {
  const candidates = [...(baseline.addenda ?? []), ...(context.addenda ?? [])];
  const accepted = candidates.filter((addendum) => addendum && addendum.accepted !== false
    && (addendum.accepted === true || baseline.addenda?.includes(addendum) || context.addenda?.includes(addendum)));
  // An explicit accepted:false addendum must never change the baseline.
  const valid = accepted.filter((addendum) => addendum.accepted !== false);
  const unique = uniqueBy(valid, (addendum) => addendum.id ?? addendum.ref ?? sha256(addendum));
  const rooms = clean(baseline.rooms);
  const deliverables = clean(baseline.deliverables);
  let allowance = Number.isSafeInteger(baseline.revisionAllowance) ? Math.max(0, baseline.revisionAllowance!) : 0;
  const clauseRefs = ['baseline:rooms', 'baseline:deliverables', 'baseline:revisions', 'baseline:exclusions'];
  for (const addendum of unique) {
    for (const room of clean(addendum.rooms)) if (!rooms.some((x) => norm(x) === norm(room))) rooms.push(room);
    for (const deliverable of clean(addendum.deliverables)) {
      if (!deliverables.some((x) => norm(x) === norm(deliverable))) deliverables.push(deliverable);
    }
    if (Number.isSafeInteger(addendum.revisionAllowance)) allowance = Math.max(0, addendum.revisionAllowance!);
    if (Number.isSafeInteger(addendum.revisionAllowanceDelta)) allowance = Math.max(0, allowance + addendum.revisionAllowanceDelta!);
    clauseRefs.push(`addendum:${addendum.id ?? addendum.ref ?? 'accepted'}`);
    for (const ref of addendum.clauseRefs ?? []) if (safeText(ref, 120)) clauseRefs.push(ref);
  }
  return {
    baseline: { ...baseline, rooms, deliverables, revisionAllowance: allowance, addenda: unique },
    addendaRefs: unique.map((addendum) => addendum.id ?? addendum.ref ?? 'accepted').filter(Boolean),
    clauseRefs
  };
}

/**
 * Deterministic scope comparison against a locked, accepted baseline.
 * AI candidates can propose evidence, but only deterministic rules and the
 * baseline decide the signal; no fee or commitment is created here.
 */
export function assessChange(
  requestRef: string, baselineVersion: number, context: AssessChangeContext = {}
): AssessChangeResult {
  try {
    if (!safeText(requestRef, 300) || !Number.isSafeInteger(baselineVersion) || baselineVersion < 1) {
      return { ok: false, outcome: 'blocked', code: 'invalid_input', signal: null, signals: [] };
    }
    const baseline = context.baseline;
    if (!baseline || !Number.isSafeInteger(baseline.version) || baseline.version < 1) {
      return { ok: false, outcome: 'blocked', code: 'baseline_required', signal: null, signals: [] };
    }
    if (baseline.version !== baselineVersion) {
      return { ok: false, outcome: 'blocked', code: 'baseline_mismatch', signal: null, signals: [],
        effectiveBaseline: baseline };
    }
    if (baseline.locked !== true) {
      return { ok: false, outcome: 'blocked', code: 'baseline_unconfirmed', signal: null, signals: [], effectiveBaseline: baseline };
    }
    const existingSignals = Array.isArray(context.existing) ? context.existing : [];
    const priorExact = existingSignals.find((signal) => signal.sourceRef === requestRef
      && signal.baselineVersion === baselineVersion);
    if (priorExact) {
      return { ok: true, outcome: 'replayed', signal: priorExact, signals: existingSignals, effectiveBaseline: baseline };
    }
    const openForBaseline = existingSignals.filter((signal) => signal.baselineVersion === baselineVersion
      && String(signal.disposition) !== 'dismissed');

    const { baseline: effective, addendaRefs, clauseRefs } = applyAddenda(baseline, context);
    const request = context.request ?? {};
    const requestRooms = clean([...(request.rooms ?? []), ...(request.items ?? [])
      .filter((item) => itemKind(item) === 'room').map(itemValue)]);
    const requestDeliverables = clean([...(request.deliverables ?? []), ...(request.items ?? [])
      .filter((item) => itemKind(item) === 'deliverable').map(itemValue)]);
    const requestOther = (request.items ?? []).filter((item) => itemKind(item) === 'other' || itemKind(item) === 'revision');
    const aiItems = (context.aiCandidates ?? []).filter((item) => item && safeText(itemValue(item), 180));
    const aiRooms = aiItems.filter((item) => itemKind(item) === 'room').map(itemValue);
    const aiDeliverables = aiItems.filter((item) => itemKind(item) === 'deliverable').map(itemValue);
    const requestedRooms = uniqueBy([...requestRooms, ...aiRooms], norm);
    const requestedDeliverables = uniqueBy([...requestDeliverables, ...aiDeliverables], norm);

    const baselineRooms = clean(effective.rooms);
    const baselineDeliverables = clean(effective.deliverables);
    const newRooms = requestedRooms.filter((room) => !baselineRooms.some((known) => norm(known) === norm(room)));
    const extraDeliverables = requestedDeliverables
      .filter((deliverable) => !baselineDeliverables.some((known) => norm(known) === norm(deliverable)));
    const excludedMatches = requestedDeliverables.filter((deliverable) =>
      clean(effective.exclusions).some((excluded) => norm(excluded) === norm(deliverable)));
    for (const excluded of excludedMatches) {
      if (!extraDeliverables.some((item) => norm(item) === norm(excluded))) extraDeliverables.push(excluded);
    }
    const inScopeRequests = [...requestedRooms, ...requestedDeliverables]
      .filter((value) => !newRooms.includes(value) && !extraDeliverables.includes(value));

    const consumedRounds = uniqueRounds(context.rounds ?? []);
    const requestRounds = (request.isRevision || request.revisionId || request.revisionRound
      || requestOther.some((item) => itemKind(item) === 'revision') || Boolean(norm(request.text).match(/\brevision\b|\bround\b/)))
      ? 1 : 0;
    const allowance = Math.max(0, effective.revisionAllowance ?? 0);
    const exhausted = consumedRounds.length + requestRounds > allowance
      || consumedRounds.length > allowance;
    if (exhausted) clauseRefs.push('baseline:revision-exhausted');

    const isStudioError = request.isStudioError === true || request.correction === true;
    const unclearRequest = requestOther.some((item) => itemKind(item) === 'other'
        && /\b(unclear|ambiguous|maybe|not sure|possibly)\b/i.test(itemValue(item)))
      || /\b(unclear|ambiguous|maybe|not sure|possibly)\b/i.test(request.text ?? '')
      || (typeof request.confidence === 'number' && request.confidence > 0 && request.confidence < 0.5);

    let disposition: ScopeDisposition;
    if (isStudioError) disposition = 'non_chargeable';
    else if (newRooms.length > 0 || extraDeliverables.length > 0 || exhausted) disposition = 'possible_extra';
    else if (unclearRequest) disposition = 'unclear';
    else disposition = 'in_scope';

    const affectedWork = uniqueBy([
      ...newRooms.map((room) => `room:${room}`),
      ...extraDeliverables.map((deliverable) => `deliverable:${deliverable}`),
      ...(exhausted ? ['revisions'] : []),
      ...(inScopeRequests.length && disposition === 'unclear' ? inScopeRequests.map((value) => `request:${value}`) : [])
    ], norm);

    const groupKey = sha256({
      baselineVersion, disposition, isStudioError,
      newRooms: newRooms.map(norm).sort(), extraDeliverables: extraDeliverables.map(norm).sort(),
      exhausted, revisionId: (request.revisionId ?? requestRounds) ? of(request) : null
    }).slice(0, 24);

    const evidenceRefs = uniqueBy([
      requestRef,
      ...(request.sourceRef ? [request.sourceRef] : []),
      ...aiItems.map((item) => item.evidenceRef).filter((ref): ref is string => Boolean(ref)),
      ...(request.items ?? []).map((item) => item.evidenceRef).filter((ref): ref is string => Boolean(ref))
    ], (value) => value);

    const owner = Boolean(context.actor && context.actor.enabled !== false
      && (context.actor.owner === true || context.actor.role === 'owner'));
    const proposedHold = disposition === 'possible_extra' && !isStudioError;
    const existingGroup = openForBaseline.find((signal) => signal.groupKey === groupKey
      && signal.disposition === disposition);
    if (existingGroup) {
      const grouped: ScopeSignal = {
        ...existingGroup, evidenceRefs: uniqueBy([...existingGroup.evidenceRefs, ...evidenceRefs], (value) => value),
        sourceRef: existingGroup.sourceRef
      };
      return {
        ok: true, outcome: 'grouped', signal: grouped, signals: existingSignals, effectiveBaseline: effective,
        acceptedAddenda: addendaRefs, events: disposition === 'possible_extra' ? ['scope.signal.grouped'] : []
      };
    }

    const signal: ScopeSignal = {
      id: `scope-${sha256({ requestRef, baselineVersion }).slice(0, 24)}`,
      sourceRef: requestRef, baselineVersion, groupKey,
      clauseRefs: uniqueBy(clauseRefs, (value) => value),
      proposedDelta: {
        newRooms, extraDeliverables,
        revisionRoundsConsumed: consumedRounds.length,
        revisionRoundsRequested: requestRounds,
        revisionAllowance: allowance,
        affectedWork
      },
      disposition, evidenceRefs,
      estimatedImpactPence: Number.isSafeInteger(request.amountPence) ? Math.max(0, request.amountPence!) : null,
      requiresOwnerConfirmation: proposedHold || disposition === 'non_chargeable',
      proposedHold,
      holdWork: proposedHold && Boolean(context.holdConfirmed || context.confirmHold) && owner,
      revision: 1
    };
    return {
      ok: true, outcome: 'assessed', signal, signals: [...existingSignals, signal],
      effectiveBaseline: effective, acceptedAddenda: addendaRefs,
      events: disposition === 'possible_extra' ? ['scope.signal.raised'] : ['scope.signal.recorded']
    };
  } catch {
    return { ok: false, outcome: 'blocked', code: 'invalid_input', signal: null, signals: [] };
  }
}

function of(request: ScopeRequest): string | null {
  return request.revisionId ?? request.revisionRound ?? null;
}

export function lockBaseline(input: ScopeBaseline) {
  if (!input || !safeText(input.projectId ?? 'project', 80) || !Number.isSafeInteger(input.version) || input.version < 1) {
    return { ok: false as const, code: 'invalid_baseline' };
  }
  if (!safeText(input.quoteRef, 200)) return { ok: false as const, code: 'accepted_quote_required' };
  if (!clean(input.rooms).length && !clean(input.deliverables).length) {
    return { ok: false as const, code: 'baseline_scope_required' };
  }
  return {
    ok: true as const,
    baseline: {
      ...input, locked: true as const,
      rooms: clean(input.rooms), deliverables: clean(input.deliverables),
      revisionAllowance: Number.isSafeInteger(input.revisionAllowance) ? Math.max(0, input.revisionAllowance!) : 0,
      drawings: clean(input.drawings), exclusions: clean(input.exclusions), addenda: input.addenda ?? []
    }
  };
}
