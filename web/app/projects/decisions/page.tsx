import Link from 'next/link';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { SectionTabs } from '../../daybook/SectionTabs';
import { requireMember } from '../../../lib/access';
import { featureVisible } from '../../../lib/rollout/flags';
import { showProjectDate } from '../../../lib/project';
import { decisionKinds } from '../../../lib/project-decisions';
import { londonTime } from '../../../lib/studio-time';
import { Shell } from '../../shell';
import { confirmScopeSignalFromRegister } from './actions';

export const dynamic = 'force-dynamic';

const scopeNotices: Record<string, string> = {
  'scope-confirmed': 'Scope classification and hold confirmed by John.',
  denied: 'Only John can confirm a scope hold.',
  disabled: 'F14 is not enabled for this user.',
  invalid: 'Check the scope signal fields.',
  failed: 'The scope signal could not be saved.'
};
const scopeAlertNotices = new Set(['disabled', 'denied', 'invalid', 'failed']);
const pageSize = 30;

type Row = {
  id: string;
  title: string;
  kind: keyof typeof decisionKinds;
  needed_by: string | null;
  blocks_work: boolean;
  project_id: string;
  project: { title: string };
};

export default async function DecisionsPage({ searchParams }: { searchParams: Promise<{ page?: string; notice?: string }> }) {
  const { db, owner, uid, aal } = await requireMember();
  const { page, notice } = await searchParams;
  const number = page && /^\d{1,6}$/.test(page) ? Number(page) : 0;
  const start = number * pageSize;
  const today = londonTime().date;
  const { data, error } = await db.from('studio_project_decisions')
    .select('id,title,kind,needed_by,blocks_work,project_id,project:studio_projects!inner(title)').eq('status', 'open')
    .order('blocks_work', { ascending: false }).order('needed_by', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: false }).order('id', { ascending: false }).range(start, start + pageSize)
    .overrideTypes<Row[], { merge: false }>();
  const rows = data ?? [];
  const scopeEnabled = featureVisible('F14', { uid, role: owner ? 'owner' : 'staff', owner, enabled: true, aal }, process.env);
  const scopeResult = scopeEnabled ? await db.from('studio_scope_signal')
    .select('id,project_id,source_ref,disposition,proposed_delta,hold_work,estimated_impact_pence,revision,created_at')
    .order('created_at', { ascending: false }).limit(50) : null;
  const scopeSignals = (scopeResult?.data ?? []) as Record<string, unknown>[];
  const scopeProjectIds = [...new Set(scopeSignals.map((signal) => String(signal.project_id)).filter(Boolean))];
  const scopeProjectsResult = scopeProjectIds.length
    ? await db.from('studio_projects').select('id,title').in('id', scopeProjectIds) : null;
  const scopeProjects = new Map(((scopeProjectsResult?.data ?? []) as { id: string; title: string }[]).map((project) => [project.id, project.title]));
  return <Shell active="projects" owner={owner}>
    <header className="page-heading"><div>
      <Link className="text-link project-return" href="/projects"><ArrowLeft size={15} aria-hidden /> Projects</Link>
      <h1>Open decisions<span className="period" aria-hidden="true" /></h1>
      <p>Design choices and scope changes still awaiting an outcome.</p>
    </div></header>
    <SectionTabs section="projects" active="decisions" owner={owner} />
    <section className="panel" aria-label="Open decisions across projects">
      {error ? <p className="empty" role="status">Project decisions are unavailable.</p>
        : rows.length ? <ul className="enquiry-list">{rows.slice(0, pageSize).map((row) => {
          const overdue = row.needed_by && row.needed_by < today;
          return <li key={row.id}><Link className="enquiry-row" prefetch={false} href={`/projects/${row.project_id}#decisions`}>
            <div><small>{decisionKinds[row.kind]}</small><strong>{row.title}</strong></div>
            <div><small>Project</small><strong>{row.project.title}</strong></div>
            <div><small>{overdue ? 'Overdue since' : 'Needed by'}</small><strong>{showProjectDate(row.needed_by)}</strong></div>
            <span className="text-link">{row.blocks_work ? 'Blocking work' : 'View decision'} <ArrowRight size={15} aria-hidden /></span>
          </Link></li>;
        })}</ul> : <p className="empty">{number ? 'There are no decisions on this page.' : 'No open project decisions.'}</p>}
      {(number > 0 || rows.length > pageSize) && <nav className="project-card-body project-buttons" aria-label="Open decision pages">
        {number > 0 && <Link className="text-link" href={`/projects/decisions?page=${number - 1}`}>Previous decisions</Link>}
        {rows.length > pageSize && <Link className="text-link" href={`/projects/decisions?page=${number + 1}`}>More decisions</Link>}
      </nav>}
    </section>
    {scopeEnabled && <section className="panel" aria-label="Scope signals">
      <div className="panel-heading"><h2>Scope signals</h2><span className="status">{scopeSignals.length}</span></div>
      {notice && scopeNotices[notice] && <p className="notice" role={scopeAlertNotices.has(notice) ? 'alert' : 'status'}>{scopeNotices[notice]}</p>}
      {scopeResult?.error ? <p role="alert">Scope signals are unavailable.</p> : null}
      {scopeSignals.length === 0 ? <p className="empty">No scope signals are recorded.</p>
        : <ul className="enquiry-list">{scopeSignals.map((signal) => <li key={String(signal.id)}>
          <div className="enquiry-row">
            <div><small>{String(signal.disposition)} · v{String(signal.revision ?? 1)}</small><strong>{String(signal.source_ref)}</strong></div>
            <div><small>Project</small><strong>{scopeProjects.get(String(signal.project_id)) ?? String(signal.project_id).slice(0, 8)}</strong></div>
            <div><small>Hold work</small><strong>{signal.hold_work ? 'Yes' : 'No'}</strong></div>
            <div><small>Impact</small><strong>{signal.estimated_impact_pence === null || signal.estimated_impact_pence === undefined ? '—' : `£${(Number(signal.estimated_impact_pence) / 100).toFixed(2)}`}</strong></div>
          </div>
          {owner && <form className="stack" action={confirmScopeSignalFromRegister}>
            <input type="hidden" name="signal" value={String(signal.id)} />
            <div className="form-grid">
              <label>Classification<select name="disposition" defaultValue={String(signal.disposition)}>
                <option value="in_scope">In scope</option><option value="possible_extra">Possible extra</option>
                <option value="unclear">Unclear</option><option value="dismissed">Dismissed</option>
                <option value="scope_change">Scope change</option><option value="non_chargeable">Non-chargeable</option>
              </select></label>
              <label className="checkbox"><input type="checkbox" name="hold_work" value="yes" defaultChecked={Boolean(signal.hold_work)} /> Hold work</label>
            </div>
            <button className="button secondary">Confirm classification</button>
          </form>}
          <Link className="text-link" href={`/projects/${String(signal.project_id)}#scope`}>Open project scope</Link>
        </li>)}</ul>}
    </section>}
  </Shell>;
}
