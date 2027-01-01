import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireMember } from '../../../../lib/access';
import { drawingSupportNotice } from '../../../../lib/drawing-gate';
import { drawingReviewView, type DrawingAnnotationRow, type DrawingCheckRow, type DrawingFindingRow, type DrawingFileRow, type DrawingIssueView } from '../../../../lib/drawing-review-view';
import { drawingsRevisionView, type DrawingsRevisionView } from '../../../../lib/drawings-revision-view';
import { revisionComparisonFor } from '../../../../lib/revision-compare-server';
import { readAnnotationCarrySummary } from '../../../../lib/annotation-carry-server';
import { isEnquiryId } from '../../../../lib/studio';
import { Shell } from '../../../shell';
import {
  deleteDrawingFileAction, resolveFindingAction, runDrawingCheckAction,
  signOffDrawingCheckAction, uploadDrawingFileAction
} from './actions';
import { DrawingAnnotator } from './drawing-annotator';

export const dynamic = 'force-dynamic';

const notices: Record<string, { text: string; error?: boolean }> = {
  uploaded: { text: 'Drawing uploaded. Run the check before sign-off.' },
  deleted: { text: 'Drawing file removed.' },
  checked: { text: 'Drawing check complete. Read the findings before owner sign-off.' },
  'signed-off': { text: 'Drawing check signed off. This revision meets the drawing issue gate.' },
  blocked: { text: 'Sign-off blocked. Resolve the high-severity finding or record an owner override reason.', error: true },
  resolved: { text: 'Finding marked resolved.' },
  'annotation-added': { text: 'Mark added to the drawing.' },
  'annotation-updated': { text: 'Mark updated.' },
  'annotation-deleted': { text: 'Mark deleted.' },
  invalid: { text: 'Check the drawing, file, coordinates, note and confirmation before trying again.', error: true },
  denied: { text: 'Only the studio owner can upload, check, sign off, delete or edit marks. Staff can read and add marks.', error: true },
  failed: { text: 'The drawing action did not complete. Nothing was sent to the client. Try again.', error: true }
};

function when(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London'
  }).format(date);
}

function FindingList({ title, findings, project, owner }: {
  title: string;
  findings: ReturnType<typeof drawingReviewView>['files'][number]['regulationFindings'];
  project: string;
  owner: boolean;
}) {
  return <section className="stack" aria-label={title}>
    <h4>{title} · {findings.length}</h4>
    {findings.length === 0
      ? <p className="muted">No {title.toLowerCase()} recorded.</p>
      : findings.map((finding) => <article key={finding.id} className="panel integration stack">
        <div className="panel-heading">
          <div><p className="eyebrow">{finding.severityLabel} · {finding.topic} · confidence {finding.confidence}</p>
            <p>{finding.finding}</p></div>
          <span className="status">{finding.statusLabel}</span>
        </div>
        {finding.whyItMatters && <p className="muted">{finding.whyItMatters}</p>}
        <p><strong>Suggested action:</strong> {finding.suggestedAction}</p>
        <p className="muted">Source: {finding.sourceUrl
          ? <a className="text-link" href={finding.sourceUrl} target="_blank" rel="noreferrer">{finding.sourceLabel}</a>
          : finding.sourceLabel}</p>
        {finding.resolutionNote && <p className="muted">Resolution note: {finding.resolutionNote}</p>}
        {owner && finding.open && <form action={resolveFindingAction} className="stack">
          <input type="hidden" name="project" value={project} />
          <input type="hidden" name="finding" value={finding.id} />
          <label>Resolution note<input name="note" required minLength={1} maxLength={300} placeholder="What was checked or changed" /></label>
          <div><button className="button secondary">Mark finding resolved</button></div>
        </form>}
      </article>)}
  </section>;
}

function RevisionComparisonPanel({ view, project }: { view: DrawingsRevisionView; project: string }) {
  const selectedFrom = view.fromId || view.options.find((option) => option.selected)?.id || '';
  const selectedTo = view.toId || [...view.options].reverse().find((option) => option.selected)?.id || '';
  return <section className="panel integration stack" aria-labelledby="revision-comparison-title">
    <div className="panel-heading">
      <div><p className="eyebrow">{view.modeLabel}</p><h2 id="revision-comparison-title">Revision comparison</h2></div>
      <span className="status">{view.statusLabel}</span>
    </div>
    <p className="muted">Compare two drawing revisions, or two space readings when no drawing files exist. Added, removed and changed items are shown without changing the old revision.</p>
    {view.options.length > 0 && <form method="get" action={`/projects/${project}/drawings`} className="form-grid">
      <label>From revision<select name="from" defaultValue={selectedFrom}>
        <option value="">Choose a revision</option>
        {view.options.map((option) => <option key={`from-${option.id}`} value={option.id}>{option.label}</option>)}
      </select></label>
      <label>To revision<select name="to" defaultValue={selectedTo}>
        <option value="">Choose a revision</option>
        {view.options.map((option) => <option key={`to-${option.id}`} value={option.id}>{option.label}</option>)}
      </select></label>
      <div><button className="button secondary">Compare revisions</button></div>
    </form>}
    {!view.ok && <p className="notice" role="alert">{view.error}</p>}
    {view.ok && view.empty && <p className="empty">{view.summary}</p>}
    {view.ok && !view.empty && <p className="notice" role={view.status === 'missing' ? 'alert' : 'status'}>{view.summary}</p>}
    {view.ok && view.missing.length > 0 && <ul>{view.missing.map((item) => <li key={item}>{item}</li>)}</ul>}
    {view.ok && view.status === 'different' && <>
      <p className="muted">{view.counts.added} added · {view.counts.removed} removed · {view.counts.changed} changed</p>
      <div className="form-grid">{view.categorySections.map((section) => <section key={section.key} className="stack" aria-label={section.label}>
        <h3>{section.label}</h3>
        {section.empty
          ? <p className="muted">No changes.</p>
          : <dl className="proposal-list">
            {section.added.map((row) => <div key={`added-${row.key}`}><dt>Added · {row.label}</dt><dd>{row.after}</dd></div>)}
            {section.removed.map((row) => <div key={`removed-${row.key}`}><dt>Removed · {row.label}</dt><dd>{row.before}</dd></div>)}
            {section.changed.map((row) => <div key={`changed-${row.key}`}><dt>Changed · {row.label}</dt><dd>{row.before} → {row.after}</dd></div>)}
          </dl>}
      </section>)}</div>
    </>}
    {view.modeLabel === 'Space readings' && <p className="muted">Space readings are unconfirmed observations, not measured facts. Treat differences as items to check.</p>}
    <p className="muted" role="status">{view.carryLabel}</p>
  </section>;
}

export default async function ProjectDrawings({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notice?: string; from?: string; to?: string }>;
}) {
  const { db, owner } = await requireMember();
  const [{ id }, { notice, from, to }] = await Promise.all([params, searchParams]);
  if (!isEnquiryId(id)) notFound();

  const [project, issues, files] = await Promise.all([
    db.from('studio_projects').select('id,title').eq('id', id).maybeSingle(),
    db.from('studio_drawing_issues').select('id,drawing_ref,revision,issued_on,voided_at')
      .eq('project_id', id).order('issued_on', { ascending: false }).order('recorded_at', { ascending: false }).limit(500),
    db.from('studio_drawing_files')
      .select('id,project_id,drawing_issue_id,revision,name,media_type,bytes,check_status,created_at')
      .eq('project_id', id).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(200)
  ]);
  if (project.error || issues.error || files.error) {
    return <Shell active="projects" owner={owner}><p className="notice" role="alert">Drawing records could not be loaded. Apply the drawing review migration and refresh.</p></Shell>;
  }
  if (!project.data) notFound();
  const issueRows = (issues.data ?? []) as DrawingIssueView[];
  const fileRows = (files.data ?? []) as DrawingFileRow[];
  const fileIds = fileRows.map((file) => file.id);
  const [checks, findings, annotations] = fileIds.length
    ? await Promise.all([
      db.from('studio_drawing_checks')
        .select('id,drawing_file_id,status,summary,error,override_reason,override_by,override_at,signed_off_by,signed_off_at,created_at,completed_at')
        .in('drawing_file_id', fileIds).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(400),
      db.from('studio_drawing_findings')
        .select('id,check_id,drawing_file_id,category,severity,topic,finding,why_it_matters,suggested_action,source_label,source_url,confidence,status,resolution_note,resolved_at,created_at')
        .in('drawing_file_id', fileIds).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1000),
      db.from('studio_drawing_annotations')
        .select('id,drawing_file_id,x,y,kind,text,status,author_id,created_at')
        .in('drawing_file_id', fileIds).order('created_at', { ascending: true }).order('id', { ascending: true }).limit(1000)
    ])
    : [{ data: [], error: null }, { data: [], error: null }, { data: [], error: null }];
  const recordsUnavailable = Boolean(checks.error || findings.error || annotations.error);
  const checkRows = recordsUnavailable ? [] : (checks.data ?? []) as DrawingCheckRow[];
  const findingRows = recordsUnavailable ? [] : (findings.data ?? []) as DrawingFindingRow[];
  const annotationRows = recordsUnavailable ? [] : (annotations.data ?? []) as DrawingAnnotationRow[];
  const view = drawingReviewView({ files: fileRows, checks: checkRows, findings: findingRows, annotations: annotationRows, issues: issueRows });
  const [comparisonResult, carryResult] = await Promise.all([
    revisionComparisonFor(db, id, from ?? null, to ?? null)
      .catch(() => ({ ok: false as const, error: 'Revision comparison could not be loaded. Apply the migration and refresh.' })),
    readAnnotationCarrySummary(db, id)
      .catch(() => ({ ok: false, carried: 0, stale: 0, error: 'Carry counts are unavailable.' }))
  ]);
  const revisionView = drawingsRevisionView({ comparison: comparisonResult, carries: carryResult, fromId: from ?? null, toId: to ?? null });
  const activeIssues = issueRows.filter((issue) => !issue.voided_at);
  const message = notice ? notices[notice] : undefined;

  return <Shell active="projects" owner={owner}>
    <header className="page-heading">
      <div><p className="eyebrow">{project.data.title}</p><h1>Drawings, checks and marks<span className="period" aria-hidden="true" /></h1>
        <p>Upload a drawing revision, check it against the regulation library, record marks and sign it off before issue.</p></div>
      <Link className="button secondary" href={`/projects/${id}`}>Back to project</Link>
    </header>
    <p className="notice">{drawingSupportNotice}</p>
    {message && <p className="notice" role={message.error ? 'alert' : 'status'}>{message.text}</p>}

    <section className="panel integration stack" aria-labelledby="drawing-gate-title">
      <div className="panel-heading">
        <div><p className="eyebrow">Pre-issue gate</p><h2 id="drawing-gate-title">Drawing sign-off state</h2></div>
        <span className="status">{view.gate.ok ? 'Clear' : `${view.gate.blocked} blocked`}</span>
      </div>
      <p role={view.gate.ok ? 'status' : 'alert'}>{view.gate.message}</p>
      <p className="muted">{view.counts.total} files · {view.counts.signedOff} signed off · {view.counts.complete} awaiting sign-off · {view.counts.running} checking · {view.counts.failed} failed · {view.counts.unchecked} unchecked · {view.counts.openHigh} open high-severity findings.</p>
    </section>

    <RevisionComparisonPanel view={revisionView} project={id} />

    {owner && <section className="panel integration stack" aria-labelledby="drawing-upload-title">
      <h2 id="drawing-upload-title">Upload a drawing file</h2>
      {activeIssues.length === 0
        ? <p className="muted">Record a drawing issue first on the <Link className="text-link" href={`/projects/${id}#drawing-issues`}>project page</Link>, then upload its file here.</p>
        : <form action={uploadDrawingFileAction} className="stack">
          <input type="hidden" name="project" value={id} />
          <label>Drawing issue<select name="issue" required defaultValue="">
            <option value="">Choose the drawing revision</option>
            {activeIssues.map((issue) => <option key={issue.id} value={issue.id}>{issue.drawing_ref} · Rev {issue.revision}</option>)}
          </select></label>
          <label>Drawing file<input type="file" name="file" accept=".pdf,application/pdf,image/jpeg,image/png,image/webp" required /></label>
          <p className="muted">PDF, JPEG, PNG or WebP up to 25 MB. The file type is checked from its bytes. Every active drawing file needs a signed-off check before issued documents or client publication.</p>
          <div><button className="button">Upload drawing</button></div>
        </form>}
    </section>}

    {recordsUnavailable && <p className="notice" role="alert">Some drawing checks or marks could not be loaded. Refresh before issuing or signing off.</p>}
    {view.empty
      ? <section className="panel"><p className="empty">No drawing files are uploaded for this project yet.</p></section>
      : <div className="stack">{view.files.map((file) => {
        const original = fileRows.find((row) => row.id === file.id);
        const fileAnnotations = annotationRows.filter((annotation) => annotation.drawing_file_id === file.id)
          .map((annotation) => ({ id: annotation.id, x: annotation.x, y: annotation.y, kind: annotation.kind, text: annotation.text, status: annotation.status, author_id: annotation.author_id }));
        return <article key={file.id} id={`drawing-file-${file.id}`} className="panel integration stack">
          <div className="panel-heading">
            <div><p className="eyebrow">{file.issueLabel}{file.issueVoided ? ' · Issue voided' : ''}</p><h2>{file.name}</h2></div>
            <span className="status">{file.checkStatusLabel}</span>
          </div>
          <p className="muted">{file.sizeLabel} · {file.mediaType} · uploaded {when(original?.created_at)} · {file.annotationCount} marks ({file.openAnnotations} open)</p>
          <p><a className="text-link" href={file.previewHref} target="_blank" rel="noreferrer">Open private drawing file</a>
            {' · '}<a className="text-link" href={file.exportHref} target="_blank" rel="noreferrer">Download marked PDF</a></p>

          <div className="review-actions">
            {owner && <form action={runDrawingCheckAction}>
              <input type="hidden" name="project" value={id} />
              <input type="hidden" name="file" value={file.id} />
              <button className="button secondary">{file.checkStatus === 'failed' ? 'Retry check' : file.latestCheck ? 'Run check again' : 'Run drawing check'}</button>
            </form>}
            {owner && <details>
              <summary>Delete drawing file</summary>
              <form action={deleteDrawingFileAction} className="stack">
                <input type="hidden" name="project" value={id} />
                <input type="hidden" name="file" value={file.id} />
                <label className="checkbox"><input type="checkbox" name="confirm" value="yes" required /> I understand this removes the drawing file, its checks and its marks.</label>
                <button className="button secondary">Delete drawing file</button>
              </form>
            </details>}
          </div>

          {file.latestCheck ? <section className="panel integration stack">
            <div className="panel-heading">
              <div><p className="eyebrow">Latest check · {when(file.latestCheck.completedAt ?? file.latestCheck.signedOffAt)}</p>
                <h3>{file.latestCheck.summary || file.latestCheck.error || 'No check summary recorded.'}</h3></div>
              <span className="status">{file.latestCheck.status}</span>
            </div>
            {file.latestCheck.error && <p className="notice" role="alert">{file.latestCheck.error}</p>}
            {file.latestCheck.signedOffAt && <p>Signed off {when(file.latestCheck.signedOffAt)}.</p>}
            {file.latestCheck.overrideReason && <p className="notice" role="status">Owner override: {file.latestCheck.overrideReason} ({when(file.latestCheck.overrideAt)}).</p>}
            {owner && file.latestCheck.status === 'complete' && <form action={signOffDrawingCheckAction} className="stack">
              <input type="hidden" name="project" value={id} />
              <input type="hidden" name="check" value={file.latestCheck.id} />
              <p className="muted">{file.signOff.message}</p>
              <label>Owner override reason {file.signOff.needsReason ? '(required while a high-severity finding is open)' : '(optional)'}
                <textarea name="reason" rows={2} maxLength={600} required={file.signOff.needsReason} placeholder="Why this can be signed off, or what will be checked before issue" />
              </label>
              <div><button className="button">Sign off drawing check</button></div>
            </form>}
            {file.openHigh > 0 && <p className="notice" role="alert">{file.openHigh} high-severity {file.openHigh === 1 ? 'finding is' : 'findings are'} open. Sign-off needs the owner’s reason or each finding resolved.</p>}
          </section> : <p className="muted">No drawing check has run yet. Run the check before sign-off.</p>}

          {file.latestCheck && <div className="form-grid">
            <FindingList title="Building regulation flags" findings={file.regulationFindings} project={id} owner={owner} />
            <FindingList title="Drawing quality flags" findings={file.qualityFindings} project={id} owner={owner} />
          </div>}

          <section className="stack" aria-label={`Marks on ${file.name}`}>
            <h3>Drawing marks</h3>
            <DrawingAnnotator project={id} drawingId={file.id} mediaType={file.mediaType}
              previewHref={file.previewHref} annotations={fileAnnotations} owner={owner} />
          </section>
        </article>;
      })}</div>}
  </Shell>;
}
