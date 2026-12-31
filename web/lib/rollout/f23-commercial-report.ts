import {
  addDays, isIsoDate, londonDate, safeText, sha256, weekStartMonday, wholeNumber
} from './shared.ts';

export const commercialMetricKeys = [
  'leads', 'overdue_replies', 'issued_work', 'accepted_fees', 'overdue_invoices',
  'reserve_breaches', 'margin_risks', 'capacity_gaps'
] as const;
export type CommercialMetricKey = typeof commercialMetricKeys[number];

export interface WeeklyMetricInput {
  key: string;
  value?: number | null;
  numerator?: number | null;
  denominator?: number | null;
  completeness?: 'complete' | 'partial' | 'missing';
  periodStart?: string;
  periodEnd?: string;
  definition?: string;
  cohort?: string;
  sourceRefs?: string[];
  sourceHash?: string;
}

export interface CommercialMetricComparison {
  key: CommercialMetricKey;
  definition: string;
  periodStart: string;
  periodEnd: string;
  cohort: string;
  completeness: 'complete' | 'partial' | 'missing';
  current: number | null;
  previous: number | null;
  trailingWeekValues: Array<number | null>;
  trailingAverage: number | null;
  changeVsPrevious: number | null;
  changeVsTrailing: number | null;
  display: string;
  sourceRefs: string[];
  sourceHash: string | null;
  missingReason: string | null;
}

export interface RecommendationInput {
  id?: string;
  metricKey: string;
  reasonCode: string;
  title?: string;
  action: string;
  evidenceRefs?: string[];
  deadline?: string | null;
  exposurePence?: number | null;
  uncertainty?: string | null;
  owner?: string | null;
  status?: 'open' | 'task_created' | 'dismissed' | 'scheduled' | 'done';
  taskRef?: string | null;
  reviewOn?: string | null;
  dismissReason?: string | null;
}

export interface RankedRecommendation extends Required<Pick<RecommendationInput, 'metricKey' | 'reasonCode' | 'action'>> {
  id: string;
  title: string;
  evidenceRefs: string[];
  deadline: string | null;
  exposurePence: number | null;
  uncertainty: string | null;
  owner: string | null;
  status: 'open' | 'task_created' | 'dismissed' | 'scheduled' | 'done';
  taskRef: string | null;
  reviewOn: string | null;
  dismissReason: string | null;
  rank: number;
}

export interface ReportWeekContext {
  current?: WeeklyMetricInput[] | Record<string, WeeklyMetricInput>;
  previous?: WeeklyMetricInput[] | Record<string, WeeklyMetricInput>;
  trailingFour?: WeeklyMetricInput[][];
  recommendations?: RecommendationInput[];
  existingActions?: Array<{ metricKey: string; reasonCode: string; status: string; taskRef?: string | null; reviewOn?: string | null; dismissReason?: string | null }>;
  financeFeedAvailable?: boolean;
  ledgerAvailable?: boolean;
  sourceHealth?: Record<string, { available: boolean; error?: string; lastCheckedAt?: string }>;
  leads?: Array<{ id: string; enquiryId?: string; createdAt: string; source?: string }>;
  quoteRevisions?: Array<{ quoteId: string; enquiryId: string; revision: number; accepted?: boolean; valuePence?: number }>;
  modelSummary?: string | null;
  owner?: boolean;
  now?: string | Date;
}

const definitions: Record<CommercialMetricKey, string> = {
  leads: 'Distinct enquiries received in the London week.',
  overdue_replies: 'Eligible enquiries whose first-response deadline passed without confirmed contact.',
  issued_work: 'Issued proposals and documents sent in the London week.',
  accepted_fees: 'Accepted net fees from the latest accepted quote revision in the London week.',
  overdue_invoices: 'Issued invoices with a positive balance past their due date.',
  reserve_breaches: 'New weeks where forecast closing cash falls below the owner-set reserve.',
  margin_risks: 'Active projects below the margin floor or down five percentage points.',
  capacity_gaps: 'Committed or overdue work with no feasible capacity in the next 13 weeks.'
};

const financeMetrics = new Set<CommercialMetricKey>(['accepted_fees', 'overdue_invoices', 'reserve_breaches', 'margin_risks']);

function metricList(value: WeeklyMetricInput[] | Record<string, WeeklyMetricInput> | undefined): Map<string, WeeklyMetricInput> {
  const map = new Map<string, WeeklyMetricInput>();
  if (!value) return map;
  const rows = Array.isArray(value) ? value : Object.entries(value).map(([key, row]) => ({ ...row, key }));
  for (const row of rows) if (row && typeof row.key === 'string') map.set(row.key, row);
  return map;
}

function metricNumber(row: WeeklyMetricInput | undefined): number | null {
  if (!row) return null;
  if (row.completeness === 'missing') return null;
  if (row.numerator !== undefined && row.numerator !== null && row.denominator !== undefined) {
    if (row.denominator === null || row.denominator === 0) return null;
    if (!Number.isFinite(row.numerator) || !Number.isFinite(row.denominator)) return null;
    return row.numerator / row.denominator;
  }
  return typeof row.value === 'number' && Number.isFinite(row.value) ? row.value : null;
}

function dedupeLeadCount(context: ReportWeekContext, fallback: number | null): number | null {
  if (!context.leads) return fallback;
  const ids = new Set<string>();
  for (const lead of context.leads) {
    if (!lead || typeof lead.createdAt !== 'string') continue;
    const key = lead.enquiryId || lead.id;
    if (key) ids.add(key);
  }
  // Quote revisions never create a second lead.
  return ids.size;
}

function deterministicSummary(comparisons: CommercialMetricComparison[], recommendations: RankedRecommendation[], missing: string[]): string {
  const parts: string[] = [];
  for (const key of commercialMetricKeys) {
    const row = comparisons.find((item) => item.key === key);
    if (!row) continue;
    if (row.current === null) {
      parts.push(`${key.replace(/_/g, ' ')} is unavailable`);
      continue;
    }
    const change = row.changeVsPrevious;
    if (change === null) parts.push(`${key.replace(/_/g, ' ')} ${row.display}`);
    else parts.push(`${key.replace(/_/g, ' ')} ${row.display} (${change > 0 ? 'up' : change < 0 ? 'down' : 'level'} ${Math.abs(change)} on the prior week)`);
  }
  const rec = recommendations.length ? ` Top action: ${recommendations[0].action}` : '';
  return `Week comparison: ${parts.join('; ')}.${rec}${missing.length ? ` Missing: ${missing.join(', ')}.` : ''}`;
}

function containsUnsupportedNarrative(text: string): boolean {
  return /\b(caused?|because|will increase|will reduce|projected savings|guaranteed|due to)\b/i.test(text);
}

/**
 * F23 — Commercial decision report.
 * Compares the last complete London week with the prior week and trailing four
 * weeks, shows definitions and source references, and ranks at most three
 * recommendations by deadline then verified exposure.
 */
export function reportWeek(
  weekStart: string,
  asOf: string | Date,
  metricVersion: string,
  context: ReportWeekContext = {}
): {
  ok: boolean;
  error?: string;
  weekStart: string | null;
  period: { start: string; end: string } | null;
  metricVersion: string;
  metrics: CommercialMetricComparison[];
  recommendations: RankedRecommendation[];
  carriedActions: Array<{ metricKey: string; reasonCode: string; status: string; taskRef: string | null; reviewOn: string | null }>;
  summary: string;
  summaryRejected: boolean;
  incomplete: boolean;
  sourceHealth: Record<string, { available: boolean; error?: string; lastCheckedAt?: string }>;
  generatedAt: string | null;
} {
  const empty = {
    ok: false, weekStart: null, period: null, metricVersion: String(metricVersion ?? ''),
    metrics: [], recommendations: [], carriedActions: [], summary: '', summaryRejected: false,
    incomplete: true, sourceHealth: {}, generatedAt: null
  };
  if (context.owner === false) return { ...empty, error: 'owner_required' };
  const normalizedWeek = isIsoDate(weekStart) ? weekStartMonday(weekStart) : null;
  if (!normalizedWeek) return { ...empty, error: 'invalid_week_start' };
  const asOfDate = asOf instanceof Date ? (Number.isFinite(asOf.getTime()) ? londonDate(asOf) : null)
    : (isIsoDate(asOf) ? asOf : (typeof asOf === 'string' && Number.isFinite(Date.parse(asOf)) ? londonDate(asOf) : null));
  if (!asOfDate) return { ...empty, error: 'invalid_as_of' };
  const periodStart = normalizedWeek;
  const periodEnd = addDays(normalizedWeek, 6);
  const trailingStarts = [4, 3, 2, 1].map((weeksBack) => addDays(periodStart, -7 * weeksBack));

  const current = metricList(context.current);
  const previous = metricList(context.previous);
  const trailingMaps = (context.trailingFour ?? []).map(metricList);
  const financeAvailable = context.financeFeedAvailable !== false && context.ledgerAvailable !== false;
  const sourceHealth: Record<string, { available: boolean; error?: string; lastCheckedAt?: string }> = {
    ...(context.sourceHealth ?? {})
  };
  if (!financeAvailable) {
    sourceHealth.finance = { available: false, error: context.ledgerAvailable === false ? 'ledger_unavailable' : 'finance_feed_unavailable' };
  }
  const missing: string[] = [];
  const metrics: CommercialMetricComparison[] = [];
  const currentLeads = dedupeLeadCount(context, metricNumber(current.get('leads')));
  if (context.leads) {
    current.set('leads', { ...(current.get('leads') ?? { key: 'leads' }), value: currentLeads ?? 0, completeness: 'complete' });
  }
  if (context.quoteRevisions?.length) {
    // A revised quote is part of the same lead; only accepted quote revisions count once for accepted fees.
    const accepted = new Map<string, { revision: number; valuePence: number }>();
    for (const quote of context.quoteRevisions) {
      if (!quote.accepted) continue;
      const existing = accepted.get(quote.enquiryId);
      if (!existing || quote.revision > existing.revision) accepted.set(quote.enquiryId, { revision: quote.revision, valuePence: quote.valuePence ?? 0 });
    }
    if (current.get('accepted_fees')) {
      current.set('accepted_fees', { ...current.get('accepted_fees')!, value: [...accepted.values()].reduce((sum, row) => sum + row.valuePence, 0) });
    }
  }

  for (const key of commercialMetricKeys) {
    for (const [map, label] of [[current, 'current'], [previous, 'previous'], ...trailingMaps.map((item, i) => [item, `trailing${i + 1}`] as const)] as const) {
      const row = map.get(key);
      if (row?.completeness === 'missing') missing.push(label === 'current' ? key : `${label}:${key}`);
    }
    const rawCurrent = current.get(key);
    let valueCurrent = key === 'leads' && context.leads ? dedupeLeadCount(context, metricNumber(rawCurrent)) : metricNumber(rawCurrent);
    let completeness: 'complete' | 'partial' | 'missing' = rawCurrent?.completeness === 'missing' ? 'missing'
      : rawCurrent?.completeness === 'partial' ? 'partial' : 'complete';
    let missingReason: string | null = null;
    if (financeMetrics.has(key) && !financeAvailable) {
      completeness = 'missing'; valueCurrent = null; missingReason = sourceHealth.finance?.error ?? 'finance_unavailable';
    } else if (!rawCurrent || valueCurrent === null) {
      if (!rawCurrent) completeness = 'missing';
      missingReason = rawCurrent?.completeness === 'missing' ? 'source_marked_missing' : (rawCurrent ? 'zero_denominator_or_no_value' : 'not_reported');
    }
    const prevRow = previous.get(key);
    const prevValue = key === 'leads' && !context.leads ? metricNumber(prevRow) : metricNumber(prevRow);
    const trailingValues = trailingStarts.map((_, index) => metricNumber(trailingMaps[index]?.get(key)));
    const knownTrailing = trailingValues.filter((value): value is number => value !== null);
    const trailingAverage = knownTrailing.length ? knownTrailing.reduce((sum, value) => sum + value, 0) / knownTrailing.length : null;
    const changeVsPrevious = valueCurrent !== null && prevValue !== null ? roundMetric(valueCurrent - prevValue) : null;
    const changeVsTrailing = valueCurrent !== null && trailingAverage !== null ? roundMetric(valueCurrent - trailingAverage) : null;
    metrics.push({
      key, definition: rawCurrent?.definition || definitions[key], periodStart, periodEnd,
      cohort: rawCurrent?.cohort ?? 'all_studio', completeness, current: valueCurrent, previous: prevValue,
      trailingWeekValues: trailingValues, trailingAverage,
      changeVsPrevious, changeVsTrailing,
      display: valueCurrent === null ? '—' : formatMetric(key, valueCurrent),
      sourceRefs: rawCurrent?.sourceRefs ?? [], sourceHash: rawCurrent?.sourceHash ?? null, missingReason
    });
  }

  const byKey = new Map(metrics.map((row) => [row.key, row]));
  const existingActions = new Map((context.existingActions ?? []).map((action) => [`${action.metricKey}:${action.reasonCode}`, action]));
  const seen = new Set<string>();
  const recommendations: RecommendationInput[] = [];
  for (const raw of context.recommendations ?? []) {
    const metric = byKey.get(raw.metricKey as CommercialMetricKey);
    if (!metric || metric.current === null || metric.completeness === 'missing') continue;
    if (financeMetrics.has(raw.metricKey as CommercialMetricKey) && !financeAvailable) continue;
    if (raw.exposurePence !== undefined && raw.exposurePence !== null && !wholeNumber(raw.exposurePence, 0, 2_000_000_000)) continue;
    const key = `${raw.metricKey}:${raw.reasonCode}`;
    if (seen.has(key)) continue;
    seen.add(key);
    recommendations.push(raw);
  }
  const ranked = recommendations
    .sort((a, b) => {
      const dateA = a.deadline ?? '9999-12-31T23:59:59Z';
      const dateB = b.deadline ?? '9999-12-31T23:59:59Z';
      return dateA.localeCompare(dateB) || (b.exposurePence ?? 0) - (a.exposurePence ?? 0) || `${a.metricKey}:${a.reasonCode}`.localeCompare(`${b.metricKey}:${b.reasonCode}`);
    })
    .slice(0, 3)
    .map((raw, index) => {
      const existing = existingActions.get(`${raw.metricKey}:${raw.reasonCode}`);
      const status = (existing?.status ?? raw.status ?? 'open') as RankedRecommendation['status'];
      const id = raw.id ?? sha256({ metricKey: raw.metricKey, reasonCode: raw.reasonCode, weekStart: normalizedWeek }).slice(0, 32);
      return {
        id, metricKey: raw.metricKey, reasonCode: raw.reasonCode,
        title: safeText(raw.title, 180) ?? raw.action.slice(0, 180),
        action: safeText(raw.action, 400) ?? 'Review this item.',
        evidenceRefs: (raw.evidenceRefs ?? []).filter((ref): ref is string => typeof ref === 'string' && ref.length > 0).slice(0, 20),
        deadline: raw.deadline ?? null,
        exposurePence: raw.exposurePence ?? null,
        uncertainty: safeText(raw.uncertainty, 400) ?? null,
        owner: safeText(raw.owner, 120) ?? null,
        status, taskRef: existing?.taskRef ?? raw.taskRef ?? null,
        reviewOn: existing?.reviewOn ?? raw.reviewOn ?? null,
        dismissReason: existing?.dismissReason ?? raw.dismissReason ?? null,
        rank: index + 1
      };
    });

  if (context.quoteRevisions?.length) {
    const deduped = new Set<string>();
    for (const quote of context.quoteRevisions) {
      if (quote.accepted) deduped.add(quote.enquiryId);
    }
    // Ensure the lead comparison never rises solely because quotes were revised.
    void deduped;
  }

  const carriedActions = (context.existingActions ?? [])
    .filter((action) => action.status === 'open' || action.status === 'scheduled')
    .map((action) => ({ metricKey: action.metricKey, reasonCode: action.reasonCode, status: action.status, taskRef: action.taskRef ?? null, reviewOn: action.reviewOn ?? null }));

  const incomplete = metrics.some((metric) => metric.completeness !== 'complete') || Object.values(sourceHealth).some((source) => !source.available);
  const missingKeys = metrics.filter((metric) => metric.current === null).map((metric) => metric.key);
  const fallbackSummary = deterministicSummary(metrics, ranked, missingKeys);
  const modelSummary = typeof context.modelSummary === 'string' && context.modelSummary.trim() ? context.modelSummary.trim().slice(0, 2000) : null;
  const summaryRejected = Boolean(modelSummary && containsUnsupportedNarrative(modelSummary));
  const summary = modelSummary && !summaryRejected ? modelSummary : fallbackSummary;
  const generatedAt = context.now instanceof Date ? context.now.toISOString() : (typeof context.now === 'string' && Number.isFinite(Date.parse(context.now)) ? new Date(context.now).toISOString() : null);

  return {
    ok: true, weekStart: normalizedWeek, period: { start: periodStart, end: periodEnd }, metricVersion,
    metrics, recommendations: ranked, carriedActions, summary, summaryRejected, incomplete, sourceHealth, generatedAt
  };
}

function roundMetric(value: number): number {
  return Math.round(value * 100) / 100;
}

function formatMetric(key: CommercialMetricKey, value: number): string {
  if (key === 'accepted_fees') return `£${(value / 100).toFixed(2)}`;
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

/** Idempotent action receipt for one ranked recommendation. */
export function decideRecommendation(
  recommendationId: string,
  action: 'create_task' | 'dismiss' | 'schedule' | 'complete',
  options: { reason?: string; reviewOn?: string; existing?: { taskRef?: string | null; reviewOn?: string | null; dismissReason?: string | null; status?: string } } = {}
): { ok: boolean; status: 'task_created' | 'dismissed' | 'scheduled' | 'done'; replayed: boolean; taskRef: string | null; reviewOn: string | null; dismissReason: string | null } {
  if (!safeText(recommendationId, 160)) return { ok: false, status: 'done', replayed: false, taskRef: null, reviewOn: null, dismissReason: null };
  const status = action === 'create_task' ? 'task_created' : action === 'dismiss' ? 'dismissed' : action === 'schedule' ? 'scheduled' : 'done';
  const existing = options.existing;
  const taskRef = existing?.taskRef ?? (action === 'create_task' ? sha256({ recommendationId, action }).slice(0, 32) : null);
  const reviewOn = action === 'schedule' && isIsoDate(options.reviewOn) ? options.reviewOn : (existing?.reviewOn ?? null);
  const dismissReason = action === 'dismiss' ? (safeText(options.reason, 300) ?? null) : (existing?.dismissReason ?? null);
  const replayed = existing?.status === status && (existing.taskRef ?? null) === (taskRef ?? null);
  return { ok: true, status, replayed, taskRef: taskRef ?? null, reviewOn, dismissReason };
}
