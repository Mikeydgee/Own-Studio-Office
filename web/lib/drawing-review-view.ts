import { canSignOff, drawingGateBlockedMessage, evaluateDrawingGate, gateStateLabel, type SignOffFinding } from './drawing-gate.ts';

export interface DrawingIssueView {
  id: string;
  drawing_ref: string;
  revision: string;
  issued_on?: string | null;
  voided_at?: string | null;
}

export interface DrawingFileRow {
  id: string;
  project_id?: string;
  drawing_issue_id: string;
  revision: string;
  name: string;
  media_type: string;
  bytes: number;
  check_status: string;
  created_at: string;
}

export interface DrawingCheckRow {
  id: string;
  drawing_file_id: string;
  status: string;
  summary?: string | null;
  error?: string | null;
  override_reason?: string | null;
  override_by?: string | null;
  override_at?: string | null;
  signed_off_by?: string | null;
  signed_off_at?: string | null;
  created_at: string;
  completed_at?: string | null;
}

export interface DrawingFindingRow {
  id: string;
  check_id: string;
  drawing_file_id?: string | null;
  category: string;
  severity: string;
  topic: string;
  finding: string;
  why_it_matters?: string | null;
  suggested_action: string;
  source_label?: string | null;
  source_url?: string | null;
  confidence?: string | null;
  status: string;
  resolution_note?: string | null;
  resolved_at?: string | null;
  created_at: string;
}

export interface DrawingAnnotationRow {
  id: string;
  drawing_file_id: string;
  x: number;
  y: number;
  kind: string;
  text: string;
  status: string;
  author_id?: string | null;
  created_at: string;
}

export interface DrawingsViewInput {
  files: DrawingFileRow[];
  checks: DrawingCheckRow[];
  findings: DrawingFindingRow[];
  annotations: DrawingAnnotationRow[];
  issues: DrawingIssueView[];
}

export interface FindingView {
  id: string;
  category: 'regulation' | 'quality';
  categoryLabel: string;
  severity: 'high' | 'medium' | 'low';
  severityLabel: string;
  topic: string;
  finding: string;
  whyItMatters: string;
  suggestedAction: string;
  sourceLabel: string;
  sourceUrl: string | null;
  confidence: string;
  status: string;
  statusLabel: string;
  resolutionNote: string | null;
  open: boolean;
}

export interface DrawingFileView {
  id: string;
  name: string;
  mediaType: string;
  isImage: boolean;
  bytes: number;
  sizeLabel: string;
  revision: string;
  issueId: string;
  issueLabel: string;
  issueVoided: boolean;
  checkStatus: string;
  checkStatusLabel: string;
  previewHref: string;
  exportHref: string;
  latestCheck: {
    id: string;
    status: string;
    summary: string;
    error: string;
    completedAt: string | null;
    signedOffAt: string | null;
    overrideReason: string | null;
    overrideBy: string | null;
    overrideAt: string | null;
  } | null;
  signOff: ReturnType<typeof canSignOff>;
  regulationFindings: FindingView[];
  qualityFindings: FindingView[];
  openHigh: number;
  annotationCount: number;
  openAnnotations: number;
}

export interface DrawingsView {
  files: DrawingFileView[];
  counts: { total: number; unchecked: number; running: number; complete: number; failed: number; signedOff: number; openHigh: number };
  gate: { ok: boolean; blocked: number; message: string };
  empty: boolean;
}

function clean(value: unknown, limit = 500): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').trim().slice(0, limit);
}

function issueLabel(issue: DrawingIssueView | undefined, revision: string): string {
  if (!issue) return 'Drawing issue not found';
  return `${clean(issue.drawing_ref, 120) || 'Drawing'} · Rev ${clean(issue.revision, 32) || clean(revision, 32) || '—'}`;
}

function sizeLabel(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.ceil(bytes / 1024))} KB`;
}

const severityLabels: Record<string, string> = { high: 'High', medium: 'Medium', low: 'Low' };
const findingStatusLabels: Record<string, string> = { open: 'Open', resolved: 'Resolved' };

function findingView(row: DrawingFindingRow): FindingView | null {
  if (!row || typeof row.id !== 'string' || !row.id.trim()) return null;
  const severity = row.severity === 'high' || row.severity === 'medium' || row.severity === 'low' ? row.severity : 'low';
  const category = row.category === 'quality' ? 'quality' : 'regulation';
  const status = row.status === 'resolved' ? 'resolved' : 'open';
  const url = clean(row.source_url, 500);
  return {
    id: row.id,
    category,
    categoryLabel: category === 'quality' ? 'Drawing quality' : 'Building regulation flag',
    severity,
    severityLabel: severityLabels[severity],
    topic: clean(row.topic, 120) || 'General',
    finding: clean(row.finding, 700),
    whyItMatters: clean(row.why_it_matters, 700),
    suggestedAction: clean(row.suggested_action, 500),
    sourceLabel: clean(row.source_label, 200) || (category === 'quality' ? 'Drawing quality' : 'Source not recorded'),
    sourceUrl: /^https?:\/\//i.test(url) ? url : null,
    confidence: clean(row.confidence, 60) || 'Not stated',
    status,
    statusLabel: findingStatusLabels[status] ?? 'Open',
    resolutionNote: clean(row.resolution_note, 300) || null,
    open: status === 'open'
  };
}

function newestFirst<T extends { created_at?: string | null; id?: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => clean(b.created_at, 40).localeCompare(clean(a.created_at, 40))
    || clean(b.id, 60).localeCompare(clean(a.id, 60)));
}

/** Plain grouping for the drawings screen. Missing or malformed rows never throw. */
export function drawingReviewView(input: DrawingsViewInput): DrawingsView {
  const files = Array.isArray(input.files) ? input.files.filter((row) => row && typeof row.id === 'string') : [];
  const checks = Array.isArray(input.checks) ? input.checks.filter((row) => row && typeof row.id === 'string') : [];
  const findings = Array.isArray(input.findings) ? input.findings.filter((row) => row && typeof row.id === 'string') : [];
  const annotations = Array.isArray(input.annotations) ? input.annotations.filter((row) => row && typeof row.id === 'string') : [];
  const issues = new Map((Array.isArray(input.issues) ? input.issues : [])
    .filter((row) => row && typeof row.id === 'string').map((row) => [row.id, row]));

  const counts = { total: files.length, unchecked: 0, running: 0, complete: 0, failed: 0, signedOff: 0, openHigh: 0 };
  const rows: DrawingFileView[] = files.map((file) => {
    const fileChecks = newestFirst(checks.filter((check) => check.drawing_file_id === file.id));
    const latest = fileChecks[0] ?? null;
    const fileFindings = latest ? newestFirst(findings.filter((finding) => finding.check_id === latest.id)) : [];
    const findingViews = fileFindings.flatMap((finding) => {
      const view = findingView(finding);
      return view ? [view] : [];
    });
    const regulationFindings = findingViews.filter((finding) => finding.category === 'regulation');
    const qualityFindings = findingViews.filter((finding) => finding.category === 'quality');
    const openHigh = findingViews.filter((finding) => finding.open && finding.severity === 'high').length;
    counts.openHigh += openHigh;
    const status = file.check_status === 'signed-off' ? 'signed-off'
      : file.check_status === 'complete' ? 'complete'
        : file.check_status === 'failed' ? 'failed'
          : file.check_status === 'running' || file.check_status === 'queued' ? 'running' : 'unchecked';
    if (status === 'signed-off') counts.signedOff += 1;
    else if (status === 'complete') counts.complete += 1;
    else if (status === 'failed') counts.failed += 1;
    else if (status === 'running') counts.running += 1;
    else counts.unchecked += 1;
    const issue = issues.get(file.drawing_issue_id);
    const fileAnnotations = annotations.filter((annotation) => annotation.drawing_file_id === file.id);
    const signOffFindings: SignOffFinding[] = findingViews.map((finding) => ({ severity: finding.severity, status: finding.status }));
    return {
      id: file.id,
      name: clean(file.name, 180) || 'Untitled drawing',
      mediaType: clean(file.media_type, 80) || 'application/octet-stream',
      isImage: ['image/jpeg', 'image/png', 'image/webp'].includes(file.media_type),
      bytes: Number.isFinite(file.bytes) ? file.bytes : 0,
      sizeLabel: sizeLabel(Number(file.bytes)),
      revision: clean(file.revision, 32),
      issueId: clean(file.drawing_issue_id, 80),
      issueLabel: issueLabel(issue, file.revision),
      issueVoided: Boolean(issue?.voided_at),
      checkStatus: status,
      checkStatusLabel: gateStateLabel(status),
      previewHref: `/api/drawing-files/${file.id}`,
      exportHref: `/api/drawing-files/${file.id}/annotated`,
      latestCheck: latest ? {
        id: latest.id,
        status: clean(latest.status, 40) || 'queued',
        summary: clean(latest.summary, 1600),
        error: clean(latest.error, 500),
        completedAt: clean(latest.completed_at, 60) || null,
        signedOffAt: clean(latest.signed_off_at, 60) || null,
        overrideReason: clean(latest.override_reason, 600) || null,
        overrideBy: clean(latest.override_by, 80) || null,
        overrideAt: clean(latest.override_at, 60) || null
      } : null,
      signOff: canSignOff({ status: latest?.status ?? 'unchecked', findings: signOffFindings }),
      regulationFindings,
      qualityFindings,
      openHigh,
      annotationCount: fileAnnotations.length,
      openAnnotations: fileAnnotations.filter((annotation) => annotation.status !== 'resolved').length
    };
  });
  const gate = evaluateDrawingGate(rows.map((row) => ({
    id: row.id, name: row.name, checkStatus: row.issueVoided ? 'signed-off' : row.checkStatus, voided: row.issueVoided
  })));
  return { files: rows, counts, gate, empty: rows.length === 0 };
}

export { drawingGateBlockedMessage };
