import { isIsoDate, isIsoDateTime, safeText, sha256 } from './shared.ts';

export type TimelineKind = 'enquiry' | 'meeting' | 'approval' | 'document' | 'promise' | 'message' | 'payment'
  | 'handover' | 'task' | 'note' | 'decision' | 'variation' | 'other';
export type TimelineVisibility = 'client' | 'staff' | 'owner';

export interface TimelineEvent {
  id: string;
  projectId: string;
  clientId?: string | null;
  clientName?: string | null;
  enquiryId?: string | null;
  kind: TimelineKind;
  occurredAt: string;
  title: string;
  summary?: string | null;
  sourceRef: string;
  sourceId: string;
  href?: string | null;
  visibility?: TimelineVisibility;
  category?: string | null;
  ownerOnly?: boolean;
  data?: Record<string, unknown>;
}

export interface TimelineViewer {
  uid?: string;
  role: 'owner' | 'staff' | 'client' | 'anon';
  enabled?: boolean;
  aal?: string | null;
  canViewFinance?: boolean;
  canViewTeamNotes?: boolean;
}

export interface StudioScope {
  projectIds: string[];
  clientId?: string | null;
  clientIds?: string[];
  viewer: TimelineViewer;
  scopeVersion?: string | number;
}

export interface TimelineFilters {
  projectId?: string;
  from?: string;
  to?: string;
  category?: string;
  kind?: TimelineKind;
  cursor?: { occurredAt: string; id: string } | string | null;
  limit?: number;
}

export interface TimelinePage {
  ok: boolean;
  reason?: string;
  events: TimelineEvent[];
  nextCursor: { occurredAt: string; id: string } | null;
  total: number;
  ambiguousIdentities: Array<{ name: string; projectIds: string[] }>;
  scopeKey: string;
}

const allowedKinds = new Set<TimelineKind>([
  'enquiry', 'meeting', 'approval', 'document', 'promise', 'message', 'payment',
  'handover', 'task', 'note', 'decision', 'variation', 'other'
]);

export function scopeKey(scope: StudioScope): string {
  return sha256({
    projectIds: [...new Set(scope.projectIds)].sort(),
    clientId: scope.clientId ?? null,
    role: scope.viewer?.role ?? 'anon',
    version: scope.scopeVersion ?? null
  }).slice(0, 24);
}

function canViewEvent(event: TimelineEvent, scope: StudioScope): boolean {
  const viewer = scope.viewer;
  if (!viewer || viewer.role === 'anon') return false;
  if (viewer.enabled === false) return false;
  if (viewer.aal !== undefined && viewer.aal !== null && viewer.aal !== 'aal2') return false;
  if (!scope.projectIds.includes(event.projectId)) return false;
  if (scope.clientId && event.clientId && event.clientId !== scope.clientId) return false;
  if (scope.viewer.role === 'client') {
    return event.visibility === 'client' && !event.ownerOnly && event.kind !== 'payment' && event.kind !== 'note';
  }
  const owner = viewer.role === 'owner';
  if (!owner) {
    if (event.ownerOnly || event.visibility === 'owner') return false;
    if (event.kind === 'payment' && !viewer.canViewFinance) return false;
    if (event.kind === 'note' && !viewer.canViewTeamNotes) return false;
  }
  return true;
}

function ambiguousIdentities(events: TimelineEvent[]): Array<{ name: string; projectIds: string[] }> {
  const groups = new Map<string, Set<string>>();
  for (const event of events) {
    const name = safeText(event.clientName, 120);
    if (!name) continue;
    const key = name.toLowerCase();
    const set = groups.get(key) ?? new Set<string>();
    set.add(event.projectId);
    groups.set(key, set);
  }
  return [...groups.entries()]
    .filter(([, projectIds]) => projectIds.size > 1)
    .map(([key, projectIds]) => ({ name: events.find((event) => (event.clientName ?? '').toLowerCase() === key)?.clientName ?? key, projectIds: [...projectIds].sort() }));
}

/**
 * Build a reverse-chronological, role-filtered timeline. Records are isolated
 * by project ID, never by client display name.
 */
export function buildTimeline(events: TimelineEvent[], scope: StudioScope, filters: TimelineFilters = {}): TimelinePage {
  const okEvents = Array.isArray(events) ? events.filter((event) => event && typeof event.id === 'string'
    && typeof event.projectId === 'string' && isIsoDateTime(event.occurredAt)
    && typeof event.sourceRef === 'string' && typeof event.sourceId === 'string'
    && allowedKinds.has(event.kind)) : [];
  const scopeKeyValue = scopeKey(scope);
  if (!scope || !Array.isArray(scope.projectIds) || scope.projectIds.length === 0) {
    return { ok: false, reason: 'scope_required', events: [], nextCursor: null, total: 0, ambiguousIdentities: [], scopeKey: scopeKeyValue };
  }
  const viewer = scope.viewer;
  if (!viewer || viewer.enabled === false || viewer.role === 'anon') {
    return { ok: false, reason: 'membership_revoked', events: [], nextCursor: null, total: 0, ambiguousIdentities: [], scopeKey: scopeKeyValue };
  }
  if (viewer.aal !== undefined && viewer.aal !== null && viewer.aal !== 'aal2') {
    return { ok: false, reason: 'mfa_required', events: [], nextCursor: null, total: 0, ambiguousIdentities: [], scopeKey: scopeKeyValue };
  }
  const limit = Number.isSafeInteger(filters.limit) && filters.limit! >= 1 && filters.limit! <= 30 ? filters.limit! : 30;
  const permitted = okEvents.filter((event) => canViewEvent(event, scope));
  const ambiguous = ambiguousIdentities(okEvents.filter((event) => scope.projectIds.includes(event.projectId)));
  const from = isIsoDate(filters.from) ? filters.from! : null;
  const to = isIsoDate(filters.to) ? filters.to! : null;
  const filtered = permitted.filter((event) => {
    if (filters.projectId && event.projectId !== filters.projectId) return false;
    if (filters.category && (event.category ?? event.kind) !== filters.category) return false;
    if (filters.kind && event.kind !== filters.kind) return false;
    const day = event.occurredAt.slice(0, 10);
    if (from && day < from) return false;
    if (to && day > to) return false;
    return true;
  }).sort((a, b) => {
    const time = b.occurredAt.localeCompare(a.occurredAt);
    return time || b.id.localeCompare(a.id);
  });
  const cursor = typeof filters.cursor === 'string' && filters.cursor
    ? (() => { try { return JSON.parse(filters.cursor) as { occurredAt: string; id: string }; } catch { return null; } })()
    : filters.cursor && typeof filters.cursor === 'object' ? filters.cursor : null;
  const afterCursor = cursor && isIsoDateTime(cursor.occurredAt)
    ? filtered.filter((event) => event.occurredAt < cursor.occurredAt || (event.occurredAt === cursor.occurredAt && event.id < cursor.id))
    : filtered;
  const page = afterCursor.slice(0, limit);
  const last = page[page.length - 1];
  return {
    ok: true,
    events: page,
    nextCursor: last && afterCursor.length > limit ? { occurredAt: last.occurredAt, id: last.id } : null,
    total: filtered.length,
    ambiguousIdentities: ambiguous,
    scopeKey: scopeKeyValue
  };
}

export interface AskContext {
  events?: TimelineEvent[];
  now?: string | Date;
  currentSourceIds?: string[];
  previousScopeKey?: string | null;
  cancelled?: boolean;
  requiresSelection?: boolean;
  availableProjects?: Array<{ id: string; title: string }>;
  selectedProjectId?: string | null;
  maxExcerpts?: number;
}

export interface StudioCitation {
  eventId: string;
  sourceRef: string;
  sourceId: string;
  occurredAt: string;
  date: string;
  title: string;
  excerpt: string;
  href: string;
  scopeKey: string;
}

export interface StudioAnswer {
  ok: boolean;
  status: 'answered' | 'unknown' | 'stale' | 'cancelled' | 'needs_selection' | 'denied';
  reason?: string;
  scopeKey: string;
  contextRevision: string | number | null;
  question: string;
  answer: string;
  citations: StudioCitation[];
  evidence: StudioCitation[];
  contradictions: Array<{ claimKey: string; values: string[]; sources: string[] }>;
  proposedAction: { kind: 'task'; title: string; previewOnly: true; requiresConfirmation: true; created: false } | null;
  requestInformation: { label: string; action: 'request_information' } | null;
  needsSelection: Array<{ id: string; title: string }> | null;
  noSideEffect: true;
}

const stopwords = new Set([
  'the', 'and', 'for', 'with', 'what', 'did', 'was', 'were', 'are', 'is', 'a', 'an', 'to', 'of', 'on', 'in', 'at',
  'we', 'us', 'our', 'i', 'you', 'this', 'that', 'client', 'please', 'tell', 'me', 'about', 'from', 'have', 'has', 'had'
]);
const aliases: Record<string, string> = {
  promised: 'promise', promises: 'promise', promise: 'promise', approved: 'approval', approve: 'approval',
  approvals: 'approval', paid: 'payment', payment: 'payment', payments: 'payment', meetings: 'meeting', meet: 'meeting',
  messages: 'message', messaged: 'message', docs: 'document', documents: 'document', handed: 'handover',
  handovers: 'handover', decisions: 'decision', variations: 'variation', quotes: 'variation', quote: 'variation'
};

function tokens(question: string): string[] {
  return question.toLowerCase().replace(/[^a-z0-9\s'-]/g, ' ').split(/\s+/).map((word) => aliases[word] ?? word)
    .filter((word) => word.length >= 3 && !stopwords.has(word));
}

function evidenceText(event: TimelineEvent): string {
  return [event.kind, event.title, event.summary ?? '', event.category ?? '', JSON.stringify(event.data ?? {})].join(' ').toLowerCase();
}

function scoreEvent(event: TimelineEvent, queryTokens: string[], nowMs: number): number {
  if (queryTokens.length === 0) return 0;
  const text = evidenceText(event);
  let score = 0;
  for (const token of queryTokens) {
    if (text.includes(token)) score += token === event.kind ? 3 : 2;
  }
  if (score === 0) return 0;
  const ageDays = Math.max(0, (nowMs - Date.parse(event.occurredAt)) / 86_400_000);
  return score + Math.max(0, 1 - ageDays / 365);
}

function findContradictions(events: TimelineEvent[]): Array<{ claimKey: string; values: string[]; sources: string[] }> {
  const claims = new Map<string, Map<string, string[]>>();
  for (const event of events) {
    const data = event.data ?? {};
    const claimKey = safeText(data.claimKey ?? data.promiseKey, 120)
      ?? (event.kind === 'promise' && event.title ? `promise:${event.title.toLowerCase()}` : null);
    if (!claimKey) continue;
    const rawValue = data.value ?? data.dueOn ?? data.amountPence ?? data.promisedDate;
    if (rawValue === undefined || rawValue === null) continue;
    const value = String(rawValue);
    const map = claims.get(claimKey) ?? new Map<string, string[]>();
    map.set(value, [...(map.get(value) ?? []), event.id]);
    claims.set(claimKey, map);
  }
  return [...claims.entries()]
    .filter(([, values]) => values.size > 1)
    .map(([claimKey, values]) => ({
      claimKey,
      values: [...values.keys()].sort(),
      sources: [...values.values()].flat().sort()
    }));
}

/**
 * askStudio(scope, question, contextRevision)
 * Answers only from permitted excerpts in the current scope. A late reply after
 * a scope change or source revocation returns stale/cancelled with no citations.
 */
export function askStudio(scope: StudioScope, question: string, contextRevision: string | number, context: AskContext = {}): StudioAnswer {
  const cleanQuestion = safeText(question, 500) ?? '';
  const key = scope ? scopeKey(scope) : '';
  const base = {
    scopeKey: key, contextRevision: contextRevision ?? null, question: cleanQuestion,
    citations: [] as StudioCitation[], evidence: [] as StudioCitation[], contradictions: [] as Array<{ claimKey: string; values: string[]; sources: string[] }>,
    proposedAction: null as StudioAnswer['proposedAction'], requestInformation: null as StudioAnswer['requestInformation'],
    needsSelection: null as StudioAnswer['needsSelection'], noSideEffect: true as const
  };
  const fail = (status: StudioAnswer['status'], reason: string, answer: string): StudioAnswer => ({ ok: false, status, reason, ...base, answer });
  if (context.cancelled) return fail('cancelled', 'scope_changed', 'The request was cancelled because the active client or project changed.');
  if (!scope || !Array.isArray(scope.projectIds) || scope.projectIds.length === 0) return fail('denied', 'scope_required', 'Choose a client or project before asking.');
  if (context.previousScopeKey && context.previousScopeKey !== key) {
    return fail('stale', 'scope_changed', 'The active scope changed. This answer was discarded and nothing was saved.');
  }
  const nowDate = context.now === undefined ? new Date() : new Date(context.now);
  const nowMs = Number.isFinite(nowDate.getTime()) ? nowDate.getTime() : Date.now();
  const timeline = buildTimeline(context.events ?? [], scope, { limit: 30 });
  if (!timeline.ok) return fail('denied', timeline.reason ?? 'scope_denied', 'These records cannot be opened for this member.');

  if ((context.requiresSelection || (context.availableProjects && context.availableProjects.length > 1 && !context.selectedProjectId))
    && (!context.selectedProjectId || context.requiresSelection)) {
    const projects = (context.availableProjects ?? []).filter((project) => scope.projectIds.includes(project.id));
    if (projects.length > 1) {
      return {
        ok: false, status: 'needs_selection', reason: 'multiple_projects', ...base,
        answer: 'More than one project matches. Select the project before I answer.',
        needsSelection: projects
      };
    }
  }

  const filterProject = context.selectedProjectId && scope.projectIds.includes(context.selectedProjectId) ? context.selectedProjectId : undefined;
  const allPermitted = buildTimeline(context.events ?? [], scope, { limit: 30, projectId: filterProject });
  const permittedEvents = allPermitted.events;
  const currentSourceIds = Array.isArray(context.currentSourceIds) ? new Set(context.currentSourceIds) : null;
  let revoked = 0;
  const currentEvents = currentSourceIds
    ? permittedEvents.filter((event) => {
      const permitted = currentSourceIds.has(`${event.sourceRef}:${event.sourceId}`) || currentSourceIds.has(event.sourceId) || currentSourceIds.has(event.id);
      if (!permitted) revoked += 1;
      return permitted;
    })
    : permittedEvents;
  if (currentSourceIds && revoked > 0 && currentEvents.length === 0) {
    return fail('stale', 'source_revoked', 'The source record was revoked before the answer completed. No stale excerpt is shown.');
  }
  const queryTokens = tokens(cleanQuestion);
  const scored = currentEvents.map((event) => ({ event, score: scoreEvent(event, queryTokens, nowMs) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || b.event.occurredAt.localeCompare(a.event.occurredAt) || b.event.id.localeCompare(a.event.id));
  const maxExcerpts = Number.isSafeInteger(context.maxExcerpts) && context.maxExcerpts! >= 1 && context.maxExcerpts! <= 12 ? context.maxExcerpts! : 12;
  const chosen = scored.slice(0, maxExcerpts);
  if (chosen.length === 0) {
    return {
      ok: true, status: 'unknown', ...base,
      answer: 'I do not know from the records I can see. There is no matching evidence in this scope.',
      requestInformation: { label: 'Request the missing information', action: 'request_information' }
    };
  }
  const citations: StudioCitation[] = chosen.map(({ event }) => ({
    eventId: event.id,
    sourceRef: event.sourceRef,
    sourceId: event.sourceId,
    occurredAt: event.occurredAt,
    date: event.occurredAt.slice(0, 10),
    title: event.title,
    excerpt: (event.summary ?? event.title).slice(0, 400),
    href: safeText(event.href, 300) ?? `/records/${encodeURIComponent(event.sourceRef)}/${encodeURIComponent(event.sourceId)}`,
    scopeKey: key
  }));
  const contradictions = findContradictions(currentEvents);
  const lead = citations[0];
  const lowerQuestion = cleanQuestion.toLowerCase();
  const promiseIntent = /\bpromis(e|ed|es)\b/.test(lowerQuestion);
  const promiseCitations = citations.filter((citation) => currentEvents.find((event) => event.id === citation.eventId)?.kind === 'promise');
  const answerCitations = promiseIntent && promiseCitations.length ? promiseCitations : citations;
  const answer = promiseIntent && promiseCitations.length
    ? `I found ${promiseCitations.length} promise record${promiseCitations.length === 1 ? '' : 's'} in this scope. The records show: ${promiseCitations.map((citation) => `${citation.title} (${citation.date}, source ${citation.sourceRef}:${citation.sourceId})`).join('; ')}.`
    : `Based on the records I can see (${answerCitations.length} matching record${answerCitations.length === 1 ? '' : 's'}): ${answerCitations.slice(0, 3).map((citation) => `${citation.title} on ${citation.date}`).join('; ')}.`;
  const actionIntent = /\b(remind|follow.?up|create (a )?task|draft|send|call|schedule)\b/.test(lowerQuestion);
  const proposedAction: StudioAnswer['proposedAction'] = actionIntent ? {
    kind: 'task',
    title: `Follow up: ${lead.title}`.slice(0, 160),
    previewOnly: true,
    requiresConfirmation: true,
    created: false
  } : null;
  return {
    ok: true, status: 'answered', ...base,
    answer,
    citations: answerCitations,
    evidence: citations,
    contradictions,
    proposedAction,
    requestInformation: null
  };
}

/** Scope change helper: the previous client/project must not leak into a new answer. */
export function nextAskContext(previous: { scopeKey?: string; contextRevision?: string | number } | null, nextScope: StudioScope): { previousScopeKey: string | null; cancel: boolean; contextRevision: string } {
  const nextKey = scopeKey(nextScope);
  const changed = Boolean(previous?.scopeKey && previous.scopeKey !== nextKey);
  return {
    previousScopeKey: changed ? previous!.scopeKey! : null,
    cancel: changed,
    contextRevision: `${nextKey}:${previous?.contextRevision ?? 0}`
  };
}
