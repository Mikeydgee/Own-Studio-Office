import Link from 'next/link';
import { requireMember } from '../../../lib/access';
import {
  filterRegulationRows, regulationApprovalStates, regulationBuildingScopes, regulationLibraryView,
  regulationNations, regulationUseScopes
} from '../../../lib/regulation-library-view';
import { Shell } from '../../shell';
import { updateRegulationSourceAction } from './actions';

export const dynamic = 'force-dynamic';

const notices: Record<string, { text: string; error?: boolean }> = {
  saved: { text: 'Regulation source saved. Check that the version and last-checked date are right before relying on it.' },
  invalid: { text: 'Not saved. Check the version label, status, approval state, dates and official GOV.UK or devolved government link.', error: true },
  denied: { text: 'Only the studio owner can change a regulation source.', error: true },
  failed: { text: 'The regulation source could not be saved. Refresh and try again.', error: true }
};

export default async function RegulationLibrary({ searchParams }: {
  searchParams: Promise<{ notice?: string; nation?: string; building?: string; use?: string; approval?: string }>;
}) {
  const { db, owner } = await requireMember();
  const query = await searchParams;
  const { data, error } = await db.from('studio_regulation_sources')
    .select('id,nation,building_scope,use_scope,topic,part,title,version_label,effective_date,status,official_url,summary,last_checked,approval_state')
    .order('nation').order('building_scope').order('part').order('version_label').limit(200);
  if (error) {
    return <Shell active="knowledge" owner={owner}>
      <header className="page-heading"><div><p className="eyebrow">Company knowledge</p><h1>Regulation library</h1></div>
        <Link className="button secondary" href="/knowledge">Back to knowledge</Link></header>
      <p className="notice" role="alert">The regulation library could not be loaded. Apply the regulation library migration and refresh.</p>
    </Shell>;
  }
  const view = regulationLibraryView(data ?? []);
  const rows = filterRegulationRows(view.rows, query);
  const message = query.notice && Object.hasOwn(notices, query.notice) ? notices[query.notice] : null;
  const selectedNation = Object.hasOwn(regulationNations, query.nation ?? '') ? query.nation : '';
  const selectedBuilding = Object.hasOwn(regulationBuildingScopes, query.building ?? '') ? query.building : '';
  const selectedUse = Object.hasOwn(regulationUseScopes, query.use ?? '') ? query.use : '';
  const selectedApproval = Object.hasOwn(regulationApprovalStates, query.approval ?? '') ? query.approval : '';
  return <Shell active="knowledge" owner={owner}>
    <header className="page-heading">
      <div><p className="eyebrow">Company knowledge</p><h1>Regulation library<span className="period" aria-hidden="true" /></h1>
        <p>Versioned building regulation sources for design checks. Only approved sources reach Robin Banks and drawing checks.</p>
      </div>
      <Link className="button secondary" href="/knowledge">Back to knowledge</Link>
    </header>
    <p className="notice" role="note">Decision support. Check with building control or an approved inspector.</p>
    {message && <p className="notice" role={message.error ? 'alert' : 'status'}>{message.text}</p>}
    {!owner && <p className="muted">Staff can read approved sources. Only the studio owner can update a source.</p>}
    {view.hasInvalid && <p className="notice" role="alert">Some source rows had missing or invalid fields and were not shown.</p>}

    <section className="panel integration stack" aria-labelledby="regulation-filter-title">
      <h2 id="regulation-filter-title">Sources in the library</h2>
      <p className="muted">{view.counts.total} source{view.counts.total === 1 ? '' : 's'} · {view.counts.approved} approved · {view.counts.pending} waiting for approval · {view.counts.archived} archived</p>
      <p className="muted">Nation coverage: {Object.entries(regulationNations).map(([key, label]) => `${label} ${view.nationCounts[key as keyof typeof regulationNations]}`).join(' · ')}</p>
      <form method="get" className="form-grid">
        <label>Nation<select name="nation" defaultValue={selectedNation}>
          <option value="">All nations</option>
          {Object.entries(regulationNations).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        <label>Building scope<select name="building" defaultValue={selectedBuilding}>
          <option value="">All building scopes</option>
          {Object.entries(regulationBuildingScopes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        <label>Building use<select name="use" defaultValue={selectedUse}>
          <option value="">All building uses</option>
          {Object.entries(regulationUseScopes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        <label>Approval<select name="approval" defaultValue={selectedApproval}>
          <option value="">All approval states</option>
          {Object.entries(regulationApprovalStates).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        <div><button className="button secondary">Filter sources</button></div>
      </form>
    </section>

    {rows.length === 0 ? <section className="panel"><p className="empty">{view.empty
      ? 'No regulation sources are in the library yet. Apply the seed migration or add sources.'
      : 'No source matches these filters. Clear a filter to see more.'}</p></section>
      : <div className="stack">{rows.map((source) => <article key={source.id} id={`regulation-${source.id}`} className="panel integration stack">
        <div className="panel-heading">
          <div><p className="eyebrow">{source.nationLabel} · {source.part}</p><h2>{source.title}</h2></div>
          <span className="status">{source.statusLabel}</span>
        </div>
        <dl className="proposal-list">
          <div><dt>Version</dt><dd>{source.versionLabel}</dd></div>
          <div><dt>Approval</dt><dd>{source.approvalLabel}</dd></div>
          <div><dt>Building and use</dt><dd>{source.buildingLabel} · {source.useLabel}</dd></div>
          {source.topic && <div><dt>Topic</dt><dd>{source.topic}</dd></div>}
          {source.effectiveDate && <div><dt>Effective date</dt><dd>{source.effectiveDate}</dd></div>}
          <div><dt>Last checked</dt><dd>{source.lastChecked || 'Not recorded'}</dd></div>
        </dl>
        {source.summary && <p>{source.summary}</p>}
        {source.officialUrl
          ? <p><a className="text-link" href={source.officialUrl} target="_blank" rel="noreferrer">Open the official source</a></p>
          : <p className="notice" role="alert">No safe official https link is recorded for this source. Do not cite it until one is added.</p>}
        {owner && <details>
          <summary>Review or update this source</summary>
          <form action={updateRegulationSourceAction} className="stack">
            <input type="hidden" name="id" value={source.id} />
            <div className="form-grid">
              <label>Version label<input name="version_label" required maxLength={120} defaultValue={source.versionLabel} /></label>
              <label>Last checked<input name="last_checked" type="date" required defaultValue={source.lastChecked} /></label>
              <label>Status<select name="status" defaultValue={source.status === 'unknown' ? 'current' : source.status}>
                <option value="current">Current</option><option value="superseded">Superseded</option><option value="withdrawn">Withdrawn</option>
              </select></label>
              <label>Approval<select name="approval_state" defaultValue={source.approvalState === 'unknown' ? 'pending' : source.approvalState}>
                <option value="approved">Approved for advice</option><option value="pending">Waiting for approval</option><option value="archived">Archived</option>
              </select></label>
              <label>Effective date<input name="effective_date" type="date" defaultValue={source.effectiveDate} /></label>
            </div>
            <label>Official link<input name="official_url" type="url" required maxLength={300} defaultValue={source.officialUrl ?? ''} /></label>
            <label>Short summary<textarea name="summary" maxLength={600} rows={3} defaultValue={source.summary} /></label>
            <p className="muted">Only approved, current sources are used for regulation advice. Do not paste long copyrighted text.</p>
            <div><button className="button secondary">Save source record</button></div>
          </form>
        </details>}
      </article>)}</div>}
  </Shell>;
}
