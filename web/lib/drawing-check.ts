export type DrawingCategory = 'regulation' | 'quality';
export type DrawingSeverity = 'low' | 'medium' | 'high';
export type DrawingConfidence = 'high' | 'medium' | 'low';

export interface DrawingFinding {
  category: DrawingCategory;
  severity: DrawingSeverity;
  topic: string;
  finding: string;
  whyItMatters: string;
  suggestedAction: string;
  sourceLabel: string;
  sourceUrl: string | null;
  confidence: DrawingConfidence;
}

export interface DrawingCheckResult {
  summary: string;
  findings: DrawingFinding[];
}

export interface AllowedDrawingSource {
  title: string;
  part: string;
  versionLabel: string;
  officialUrl: string;
}

export interface DrawingNumericValue {
  metric: string;
  value: number;
  unit: string;
}

export interface RuleResultLike {
  ruleId?: string;
  topic: string;
  status: 'pass' | 'fail' | 'needs check' | 'not enough information';
  inputValue?: number | null;
  limit?: string;
  unit?: string;
  sourceLabel: string;
  sourceUrl?: string | null;
  message?: string;
}

const severities = new Set(['low', 'medium', 'high']);
const confidences = new Set(['high', 'medium', 'low']);
const categories = new Set(['regulation', 'quality']);
const control = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function parseJsonValue(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  const trimmed = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

function plain(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const clean = value.replace(/\s+/g, ' ').trim();
  if (!clean || clean.length > max || control.test(clean)) return null;
  return clean;
}

function httpsUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const url = value.trim();
  if (url.length > 500 || !/^https:\/\/[^\s]+$/i.test(url)) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' ? parsed.href.replace(/\/$/, '') : null;
  } catch {
    return null;
  }
}

function allowedMatch(sourceUrl: string, sources: AllowedDrawingSource[]): AllowedDrawingSource | null {
  const clean = sourceUrl.replace(/\/$/, '');
  return sources.find((source) => {
    if (typeof source.officialUrl !== 'string') return false;
    return source.officialUrl.trim().replace(/\/$/, '') === clean;
  }) ?? null;
}

function parseFinding(value: unknown, sources: AllowedDrawingSource[]): DrawingFinding | null {
  const row = record(value);
  if (!row) return null;
  const category = typeof row.category === 'string' && categories.has(row.category) ? row.category as DrawingCategory : null;
  const severity = typeof row.severity === 'string' && severities.has(row.severity) ? row.severity as DrawingSeverity : null;
  const confidence = typeof row.confidence === 'string' && confidences.has(row.confidence) ? row.confidence as DrawingConfidence : null;
  const topic = plain(row.topic, 80);
  const finding = plain(row.finding, 600);
  const whyItMatters = plain(row.whyItMatters, 600);
  const suggestedAction = plain(row.suggestedAction, 600);
  const sourceLabel = plain(row.sourceLabel, 200);
  if (!category || !severity || !confidence || !topic || !finding || !whyItMatters || !suggestedAction || !sourceLabel) return null;
  let sourceUrl: string | null = null;
  if (row.sourceUrl !== null && row.sourceUrl !== undefined && row.sourceUrl !== '') {
    sourceUrl = httpsUrl(row.sourceUrl);
    if (!sourceUrl) return null;
    if (!allowedMatch(sourceUrl, sources)) return null;
  }
  if (category === 'regulation' && !sourceUrl) return null;
  if (sourceUrl) {
    const source = allowedMatch(sourceUrl, sources);
    if (!source) return null;
    const label = sourceLabel.toLowerCase();
    const part = String(source.part ?? '').toLowerCase();
    const title = String(source.title ?? '').toLowerCase();
    if (!(part && label.includes(part)) && !(title && label.includes(title))) return null;
  } else if (category === 'regulation') {
    return null;
  }
  return { category, severity, topic, finding, whyItMatters, suggestedAction, sourceLabel, sourceUrl, confidence };
}

/** Strict drawing check output. Invalid or unsourced model output is rejected whole. */
export function parseDrawingCheck(raw: unknown, allowedSources: AllowedDrawingSource[]): DrawingCheckResult | null {
  if (!Array.isArray(allowedSources)) return null;
  const value = parseJsonValue(raw);
  const root = record(value);
  if (!root) return null;
  const summary = plain(root.summary, 1200);
  if (!summary || !Array.isArray(root.findings) || root.findings.length > 30) return null;
  const findings: DrawingFinding[] = [];
  for (const item of root.findings) {
    const finding = parseFinding(item, allowedSources);
    if (!finding) return null;
    findings.push(finding);
  }
  return { summary, findings };
}

/** Optional numeric values reported from a drawing. They are never verified measurements. */
export function parseDrawingNumericValues(raw: unknown): DrawingNumericValue[] {
  const value = parseJsonValue(raw);
  const root = record(value);
  if (!root || !Array.isArray(root.numericValues) || root.numericValues.length > 20) return [];
  const out: DrawingNumericValue[] = [];
  for (const entry of root.numericValues) {
    const row = record(entry);
    const metric = plain(row?.metric, 60);
    const unit = plain(row?.unit, 20);
    const number = typeof row?.value === 'number' && Number.isFinite(row.value) ? row.value : null;
    if (!metric || !unit || number === null || number < 0 || number > 1_000_000) continue;
    out.push({ metric, value: number, unit });
  }
  return out;
}

function findingKey(finding: Pick<DrawingFinding, 'category' | 'topic' | 'sourceLabel' | 'finding'>): string {
  return [finding.category, finding.topic, finding.sourceLabel, finding.finding].map((part) => part.toLowerCase().replace(/\s+/g, ' ').trim()).join('|');
}

/** Keep the first finding for each category, topic, source and text. */
export function dedupeFindings(findings: DrawingFinding[]): DrawingFinding[] {
  const seen = new Set<string>();
  const out: DrawingFinding[] = [];
  for (const finding of findings) {
    const key = findingKey(finding);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(finding);
  }
  return out;
}

/**
 * Add failing or uncertain numeric rule results to the drawing findings.
 * Passing rules and rules without enough information are not findings.
 */
export function mergeRuleFindings(findings: DrawingFinding[], ruleResults: RuleResultLike[]): DrawingFinding[] {
  const extra: DrawingFinding[] = [];
  for (const result of Array.isArray(ruleResults) ? ruleResults : []) {
    if (!result || (result.status !== 'fail' && result.status !== 'needs check')) continue;
    const topic = plain(result.topic, 80);
    const sourceLabel = plain(result.sourceLabel, 200);
    if (!topic || !sourceLabel) continue;
    const value = typeof result.inputValue === 'number' && Number.isFinite(result.inputValue)
      ? `${result.inputValue}${result.unit ? ` ${result.unit}` : ''}` : 'value needs checking';
    const limit = plain(result.limit, 120);
    const sourceUrl = result.sourceUrl ? httpsUrl(result.sourceUrl) : null;
    const findingText = result.status === 'fail'
      ? `${topic}: ${value}${limit ? ` against limit ${limit}` : ''} may not comply and needs checking.`
      : `${topic}: ${value}${limit ? ` against ${limit}` : ''} needs checking.`;
    extra.push({
      category: 'regulation',
      severity: result.status === 'fail' ? 'high' : 'medium',
      topic,
      finding: findingText.slice(0, 600),
      whyItMatters: (result.message?.trim() || 'The drawing value may not meet the cited guidance and needs checking before issue.').slice(0, 600),
      suggestedAction: 'Check the dimension against the approved source and the current project survey before issuing the drawing.',
      sourceLabel,
      sourceUrl,
      confidence: result.status === 'fail' ? 'high' : 'medium'
    });
  }
  return dedupeFindings([...findings, ...extra]).slice(0, 40);
}
