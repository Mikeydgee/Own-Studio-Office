import { isIsoDate, isIsoDateTime, safeText, sha256, uniqueBy } from './shared.ts';

export type BriefCardKind = 'failed_delivery' | 'overdue_promise' | 'deadline' | 'money_at_risk'
  | 'blocked_work' | 'opportunity' | 'approval' | 'margin' | 'capacity' | 'cash' | 'info';

export interface BriefCard {
  id: string;
  kind: BriefCardKind;
  subjectRef: string;
  title: string;
  evidenceRefs: string[];
  severity: 'critical' | 'high' | 'medium' | 'low';
  dueAt: string | null;
  metric?: number | null;
  metricLabel?: string | null;
  amountPence?: number | null;
  actionId: string;
  actionLabel: string;
  href: string;
  source: string;
  ownerLabel?: string | null;
  checkedAt?: string | null;
  amountLabel?: string | null;
}

export interface SourceHealth {
  source: string;
  status: 'ok' | 'stale' | 'unavailable';
  asOf?: string | null;
  checkedAt?: string | null;
  reason?: string | null;
}

export interface BriefViewer {
  uid?: string;
  role?: string | null;
  owner?: boolean;
  enabled?: boolean;
  aal?: string | null;
}

export interface BriefContext {
  cards?: Array<Partial<BriefCard> & { kind?: string; actionKey?: string; action?: string; subject_ref?: string; action_id?: string; due_at?: string | null }>;
  sources?: SourceHealth[];
  now?: string | Date;
  aiNarration?: string | null;
  lastDigest?: { localDay?: string; day?: string; eventKeys?: string[]; criticalCount?: number } | null;
  digestEvents?: string[];
}

export interface BriefDigest {
  key: string;
  eventKey: string;
  localDay: string;
  audienceId: string;
  shouldSend: boolean;
  extraAlert: boolean;
  counts: Record<string, number>;
  total: number;
  criticalCount: number;
  secureLink: string;
}

export interface BriefResult {
  ok: boolean;
  reason?: string;
  localDay: string;
  asOf: string;
  generatedAt: string;
  cards: BriefCard[];
  topFive: BriefCard[];
  all: BriefCard[];
  total: number;
  counts: Record<string, number>;
  sourceHealth: SourceHealth[];
  unavailableSources: SourceHealth[];
  staleSources: SourceHealth[];
  summary: string;
  narration: string;
  narrationSource: 'ai' | 'deterministic';
  narrationRejectedReason?: string;
  digest: BriefDigest | null;
  incomplete: boolean;
  allClear: boolean;
}

const kindRank: Record<BriefCardKind, number> = {
  failed_delivery: 0,
  overdue_promise: 1,
  deadline: 2,
  money_at_risk: 3,
  blocked_work: 4,
  opportunity: 5,
  cash: 6,
  margin: 7,
  capacity: 8,
  approval: 9,
  info: 10
};

const allowedKinds = new Set(Object.keys(kindRank));
const severityRank: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };

function viewerIsOwner(viewer: BriefViewer | null | undefined): boolean {
  return Boolean(viewer && viewer.enabled !== false && (viewer.owner === true || viewer.role === 'owner')
    && (viewer.aal === undefined || viewer.aal === null || viewer.aal === 'aal2'));
}

function normaliseCard(raw: NonNullable<BriefContext['cards']>[number], fallbackKind: BriefCardKind = 'info'): BriefCard | null {
  const kind = typeof raw.kind === 'string' && allowedKinds.has(raw.kind) ? raw.kind as BriefCardKind : fallbackKind;
  const subjectRef = safeText(raw.subjectRef ?? raw.subject_ref, 200);
  if (!subjectRef) return null;
  const id = safeText(raw.id, 120) ?? `${kind}:${subjectRef}`;
  const actionId = safeText(raw.actionId ?? raw.action_id ?? raw.actionKey, 160) ?? `review:${subjectRef}`;
  const dueAt = isIsoDateTime(raw.dueAt) ? raw.dueAt : isIsoDateTime(raw.due_at) ? raw.due_at! : null;
  const evidenceRefs = Array.isArray(raw.evidenceRefs)
    ? raw.evidenceRefs.filter((item): item is string => typeof item === 'string' && item.length > 0 && item.length <= 200)
    : [];
  const metric = typeof raw.metric === 'number' && Number.isFinite(raw.metric) ? raw.metric : null;
  const amountPence = typeof raw.amountPence === 'number' && Number.isSafeInteger(raw.amountPence) ? raw.amountPence : null;
  const severity = raw.severity && raw.severity in severityRank ? raw.severity : 'medium';
  return {
    id,
    kind,
    subjectRef,
    title: safeText(raw.title, 200) ?? 'Needs attention',
    evidenceRefs,
    severity,
    dueAt,
    metric,
    metricLabel: raw.metricLabel ?? null,
    amountPence,
    actionId,
    actionLabel: safeText(raw.actionLabel ?? raw.action, 80) ?? 'Review',
    href: safeText(raw.href, 300) ?? '/?filter=review#work-queue',
    source: safeText(raw.source, 80) ?? 'desk',
    ownerLabel: raw.ownerLabel ?? null,
    checkedAt: isIsoDateTime(raw.checkedAt) ? raw.checkedAt! : null,
    amountLabel: raw.amountLabel ?? null
  };
}

function sortCards(cards: BriefCard[]): BriefCard[] {
  return [...cards].sort((a, b) => {
    const rank = kindRank[a.kind] - kindRank[b.kind];
    if (rank) return rank;
    const due = (a.dueAt ?? '9999').localeCompare(b.dueAt ?? '9999');
    if (due) return due;
    const severity = (severityRank[a.severity] ?? 9) - (severityRank[b.severity] ?? 9);
    if (severity) return severity;
    return a.id.localeCompare(b.id);
  });
}

function verifiedFactText(cards: BriefCard[]): string {
  return cards.map((card) => [
    card.id, card.kind, card.subjectRef, card.title, card.dueAt ?? '', card.amountPence ?? '',
    card.metric ?? '', card.actionId, card.actionLabel, card.href, card.evidenceRefs.join(' ')
  ].join(' ')).join(' ');
}

/** Reject narration that invents an amount, date or action not in the cards. */
export function validateBriefNarration(narration: string, cards: BriefCard[], sourceUnavailable: boolean): { ok: boolean; reason?: string } {
  if (!safeText(narration, 1500)) return { ok: false, reason: 'empty_narration' };
  if (sourceUnavailable && /all clear|nothing needs|no decisions/i.test(narration)) return { ok: false, reason: 'all_clear_with_missing_source' };
  const factText = verifiedFactText(cards);
  const moneyMatches = [...narration.matchAll(/£\s?[\d,]+(?:\.\d{1,2})?/g)].map((match) => match[0].replace(/[£,\s]/g, ''));
  for (const amount of moneyMatches) {
    if (!factText.includes(amount.replace('.', '')) && !factText.includes(amount)) return { ok: false, reason: 'invented_amount' };
  }
  const dateMatches = [...narration.matchAll(/\b(?:20\d{2}-\d{2}-\d{2}|\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+20\d{2})\b/g)].map((match) => match[0]);
  for (const date of dateMatches) {
    if (!factText.includes(date)) return { ok: false, reason: 'invented_date' };
  }
  const actionIds = [...narration.matchAll(/\baction[:=]\s*([a-z0-9:_-]+)/gi)].map((match) => match[1]);
  for (const action of actionIds) {
    if (!cards.some((card) => card.actionId === action)) return { ok: false, reason: 'invented_action' };
  }
  return { ok: true };
}

function deterministicSummary(cards: BriefCard[], sourceHealth: SourceHealth[]): string {
  const unavailable = sourceHealth.filter((source) => source.status === 'unavailable');
  if (unavailable.length) {
    return `The briefing is incomplete: ${unavailable.map((source) => `${source.source} is unavailable${source.reason ? ` (${source.reason})` : ''}`).join('; ')}. This is not an all clear.`;
  }
  if (!cards.length) return 'No decisions or exceptions are waiting on the verified feeds right now. All clear.';
  const counts = new Map<string, number>();
  for (const card of cards) counts.set(card.kind, (counts.get(card.kind) ?? 0) + 1);
  const lead = cards[0];
  const parts = [...counts.entries()].map(([kind, count]) => `${count} ${kind.replaceAll('_', ' ')}`);
  return `${parts.join(', ')}. Start with ${lead.title}. ${lead.actionLabel}.`;
}

function normaliseSource(source: SourceHealth): SourceHealth | null {
  const name = safeText(source.source, 80);
  if (!name) return null;
  const status = ['ok', 'stale', 'unavailable'].includes(source.status) ? source.status : 'unavailable';
  return {
    source: name,
    status,
    asOf: isIsoDateTime(source.asOf) ? source.asOf! : null,
    checkedAt: isIsoDateTime(source.checkedAt) ? source.checkedAt! : null,
    reason: safeText(source.reason, 200) ?? null
  };
}

/** Build the owner-only ranked daily brief and its single daily digest. */
export function buildBrief(localDay: string, viewer: BriefViewer | null | undefined, asOf: string, context: BriefContext = {}): BriefResult {
  const nowDate = context.now === undefined ? new Date(asOf) : new Date(context.now);
  const nowIso = Number.isFinite(nowDate.getTime()) ? nowDate.toISOString() : new Date(0).toISOString();
  const invalid = (reason: string): BriefResult => ({
    ok: false, reason, localDay: isIsoDate(localDay) ? localDay : '', asOf: isIsoDateTime(asOf) ? asOf : '',
    generatedAt: nowIso, cards: [], topFive: [], all: [], total: 0, counts: {}, sourceHealth: [], unavailableSources: [],
    staleSources: [], summary: 'The briefing is unavailable. Refresh to try again.', narration: 'The briefing is unavailable. Refresh to try again.',
    narrationSource: 'deterministic', digest: null, incomplete: true, allClear: false
  });
  if (!viewerIsOwner(viewer)) return invalid('owner_only');
  if (!isIsoDate(localDay)) return invalid('local_day_invalid');
  if (!isIsoDateTime(asOf)) return invalid('as_of_invalid');

  const sources = (context.sources ?? []).map(normaliseSource).filter((item): item is SourceHealth => Boolean(item));
  // A missing feed list is not proof that every feed is healthy.
  const effectiveSources: SourceHealth[] = sources.length ? sources : [{ source: 'verified feeds', status: 'unavailable', reason: 'source health not provided', checkedAt: nowIso }];
  const unavailableSources = effectiveSources.filter((source) => source.status === 'unavailable');
  const staleSources = effectiveSources.filter((source) => source.status === 'stale');

  const seenAction = new Set<string>();
  const normalised = (context.cards ?? [])
    .map((raw) => ({ raw, card: normaliseCard(raw) }))
    .filter((item): item is { raw: NonNullable<BriefContext['cards']>[number]; card: BriefCard } => Boolean(item.card))
    .filter(({ raw, card }) => {
      const key = safeText(raw.actionKey, 200) ?? card.actionId;
      if (seenAction.has(key)) return false;
      seenAction.add(key);
      return true;
    })
    .map(({ card }) => card);
  const cards = sortCards(uniqueBy(normalised, (card) => card.id));
  const topFive = cards.slice(0, 5);
  const counts: Record<string, number> = {};
  for (const card of cards) counts[card.kind] = (counts[card.kind] ?? 0) + 1;
  const criticalCount = cards.filter((card) => card.severity === 'critical' || card.kind === 'failed_delivery' || card.kind === 'overdue_promise').length;
  const incomplete = unavailableSources.length > 0 || staleSources.length > 0;
  const allClear = cards.length === 0 && unavailableSources.length === 0 && staleSources.length === 0;

  const deterministic = deterministicSummary(cards, effectiveSources);
  let narration = deterministic;
  let narrationSource: 'ai' | 'deterministic' = 'deterministic';
  let narrationRejectedReason: string | undefined;
  if (typeof context.aiNarration === 'string' && context.aiNarration.trim()) {
    const validation = validateBriefNarration(context.aiNarration, cards, unavailableSources.length > 0);
    if (validation.ok) {
      narration = context.aiNarration.trim();
      narrationSource = 'ai';
    } else {
      narrationRejectedReason = validation.reason;
    }
  }

  const audienceId = viewer?.uid ?? 'owner';
  const eventKey = `${localDay}:${audienceId}:digest`;
  const digestSeed = sha256({ localDay, audienceId, cards: cards.map((card) => `${card.id}:${card.actionId}`), sourceStatus: effectiveSources.map((source) => `${source.source}:${source.status}`) });
  const digestKey = digestSeed.slice(0, 24);
  const lastDay = context.lastDigest?.localDay ?? context.lastDigest?.day;
  const priorCritical = context.lastDigest?.criticalCount ?? 0;
  const alreadyHandled = lastDay === localDay || Boolean(context.digestEvents?.includes(eventKey));
  const extraAlert = lastDay === localDay && criticalCount > priorCritical;
  const digest: BriefDigest = {
    key: digestKey,
    eventKey,
    localDay,
    audienceId,
    shouldSend: !alreadyHandled,
    extraAlert,
    counts,
    total: cards.length,
    criticalCount,
    secureLink: '/brief'
  };

  return {
    ok: true,
    localDay,
    asOf,
    generatedAt: nowIso,
    cards,
    topFive,
    all: cards.slice(5),
    total: cards.length,
    counts,
    sourceHealth: effectiveSources,
    unavailableSources,
    staleSources,
    summary: deterministic,
    narration,
    narrationSource,
    narrationRejectedReason,
    digest,
    incomplete,
    allClear
  };
}

/** New threshold crossings produce at most one extra alert per digest key. */
export function notificationEventKeys(result: BriefResult, lastThreshold: 'none' | 'high' | 'critical' = 'none'): string[] {
  if (!result.digest) return [];
  const keys = result.digest.shouldSend ? [result.digest.eventKey] : [];
  if (result.digest.criticalCount > 0 && lastThreshold !== 'critical') keys.push(`${result.digest.eventKey}:critical`);
  else if (result.digest.total >= 5 && lastThreshold === 'none') keys.push(`${result.digest.eventKey}:high`);
  return keys;
}
