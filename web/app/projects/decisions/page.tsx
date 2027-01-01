import Link from 'next/link';
import { ArrowLeft, ArrowRight, CircleAlert, Clock3, Info } from 'lucide-react';
import { SectionTabs } from '../../daybook/SectionTabs';
import { requireMember } from '../../../lib/access';
import { featureVisible } from '../../../lib/rollout/flags';
import { projectPanelHref, showProjectDate } from '../../../lib/project';
import { decisionGuidance, decisionKinds, decisionSummary } from '../../../lib/project-decisions';
import { londonTime } from '../../../lib/studio-time';
import { Shell } from '../../shell';
import styles from '../projects.module.css';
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
  cost_impact_pence: number | null;
  programme_days: number | null;
  status: 'open';
  project_id: string;
  project: { title: string };
};

type Filter = 'all' | 'blocking' | 'overdue';

const filters: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All open' },
  { key: 'blocking', label: 'Blocking work' },
  { key: 'overdue', label: 'Overdue' }
];

export default async function DecisionsPage({ searchParams }: {
  searchParams: Promise<{ page?: string; filter?: string; notice?: string }>
}) {
  const { db, owner, uid, aal } = await requireMember();
  const { page, filter: rawFilter, notice } = await searchParams;
  const number = page && /^\d{1,6}$/.test(page) ? Number(page) : 0;
  const filter: Filter = rawFilter === 'blocking' || rawFilter === 'overdue' ? rawFilter : 'all';
  const today = londonTime().date;
  const { data, error } = await db.from('studio_project_decisions')
    .select('id,title,kind,needed_by,blocks_work,cost_impact_pence,programme_days,status,project_id,project:studio_projects!inner(title)')
    .eq('status', 'open')
    .order('blocks_work', { ascending: false }).order('needed_by', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(500)
    .overrideTypes<Row[], { merge: false }>();
  const rows = data ?? [];
  const summary = decisionSummary(rows, today);
  const matching = filter === 'blocking' ? rows.filter((row) => row.blocks_work)
    : filter === 'overdue' ? rows.filter((row) => row.needed_by !== null && row.needed_by < today)
    : rows;
  const start = number * pageSize;
  const pageRows = matching.slice(start, start + pageSize);
  const filterHref = (key: Filter) => key === 'all' ? '/projects/decisions' : `/projects/decisions?filter=${key}`;
  const pageHref = (next: number) => {
    const query = new URLSearchParams();
    if (filter !== 'all') query.set('filter', filter);
    if (next > 0) query.set('page', String(next));
    const search = query.toString();
    return `/projects/decisions${search ? `?${search}` : ''}`;
  };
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
    <header className="page-heading">
      <div>
        <Link className="text-link project-return" href="/projects"><ArrowLeft size={15} aria-hidden /> Projects</Link>
        <h1>Open decisions<span className="period" aria-hidden="true">.</span></h1>
        <p>Design choices and scope changes still awaiting an outcome. Blockers come first.</p>
      </div>
    </header>
    <SectionTabs section="projects" active="decisions" owner={owner} />

    <section className="panel" aria-label="Open decisions across projects">
      <div className="panel-heading">
        <h2>Across projects</h2>
        {!error && <div className={styles.statusTop}>
          <span className="status" data-status={summary.blocking ? 'attention' : undefined}>{summary.blocking} blocking</span>
          <span className="status" data-status={summary.overdue ? 'attention' : undefined}>{summary.overdue} overdue</span>
          <span className="status">{summary.open} open</span>
        </div>}
      </div>
      {!error && <nav className="filters" aria-label="Filter open decisions">
        {filters.map((item) => {
          const count = item.key === 'blocking' ? summary.blocking : item.key === 'overdue' ? summary.overdue : summary.open;
          return <Link key={item.key} href={filterHref(item.key)} aria-current={filter === item.key ? 'page' : undefined}
            prefetch={false}>{item.label} ({count})</Link>;
        })}
      </nav>}
      {error
        ? <p role="alert" className={`notice ${styles.inlineNotice}`}>Project decisions are unavailable. Refresh the page and try again.</p>
        : pageRows.length ? <div className="project-card-body">
          <ul className={styles.cardList}>
            {pageRows.map((row) => {
              const guidance = decisionGuidance({ ...row, outcome_evidence: null }, today, owner);
              const Icon = guidance.tone === 'urgent' ? CircleAlert : Info;
              return <li key={row.id} className={styles.card} data-tone={guidance.tone} id={`decision-${row.id}`}>
                <div className={styles.cardHead}>
                  <div className={styles.cardTitle}>
                    <small className="eyebrow">{decisionKinds[row.kind]} · <Link className="text-link" href={`/projects/${row.project_id}`} prefetch={false}>{row.project.title}</Link></small>
                    <h3>{row.title}</h3>
                  </div>
                  <span className="status" data-status={guidance.tone === 'urgent' ? 'attention' : undefined}>{guidance.statusLabel}</span>
                </div>
                <p className={styles.metaLine}>
                  <Icon size={13} aria-hidden />
                  <strong>{row.needed_by ? `${guidance.overdue ? 'Overdue since' : 'Needed by'} ${showProjectDate(row.needed_by)}` : 'No deadline set'}</strong>
                  <span className={styles.ownerTag}>Owner records outcome</span>
                  {owner && <span className={styles.whoTag} data-who="owner">Owner only</span>}
                </p>
                <dl className={styles.factRow}>
                  <div><dt>Cost change</dt><dd data-unconfirmed={row.cost_impact_pence === null || undefined}>{guidance.impact.cost}</dd></div>
                  <div><dt>Programme change</dt><dd data-unconfirmed={row.programme_days === null || undefined}>{guidance.impact.programme}</dd></div>
                </dl>
                <p className={styles.nextStep}><strong>Needed to close:</strong> {guidance.evidenceNeeded}</p>
                <p className={styles.nextStep}><strong>Next step:</strong> {guidance.nextStep}</p>
                <div className={styles.cardActions}>
                  <Link className="button" prefetch={false}
                    href={owner
                      ? projectPanelHref(row.project_id, 'decision-outcome', { decision: row.id, hash: `decision-${row.id}` })
                      : projectPanelHref(row.project_id, 'decision-edit', { decision: row.id, hash: `decision-${row.id}` })}>
                    {owner ? 'Record outcome' : 'Edit decision'} <ArrowRight size={14} aria-hidden />
                  </Link>
                  <Link className="button secondary" href={`/projects/${row.project_id}`} prefetch={false}>Open project</Link>
                  {owner && <Link className="text-link" href={projectPanelHref(row.project_id, 'decision-edit', { decision: row.id, hash: `decision-${row.id}` })} prefetch={false}>
                    <Clock3 size={13} aria-hidden /> Edit details first
                  </Link>}
                </div>
              </li>;
            })}
          </ul>
          {(number > 0 || matching.length > start + pageSize) && <nav className="project-buttons" aria-label="Open decision pages" style={{ marginTop: 14 }}>
            {number > 0 && <Link className="text-link" href={pageHref(number - 1)} prefetch={false}>Previous decisions</Link>}
            {matching.length > start + pageSize && <Link className="text-link" href={pageHref(number + 1)} prefetch={false}>More decisions</Link>}
          </nav>}
        </div>
        : <div className={`project-card-body ${styles.empty}`} style={{ margin: '0 22px 22px' }}>
          <p>{number > 0 ? 'There are no decisions on this page.'
            : filter === 'blocking' ? 'No open decision is blocking work.'
            : filter === 'overdue' ? 'No open decision is overdue.'
            : 'No open project decisions. New decisions appear here until the owner records an outcome.'}</p>
          {filter !== 'all' && <Link className="text-link" href="/projects/decisions">Show all open decisions</Link>}
        </div>}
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
