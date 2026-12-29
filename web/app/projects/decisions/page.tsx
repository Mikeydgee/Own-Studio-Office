import Link from 'next/link';
import { ArrowLeft, ArrowRight, CircleAlert, Clock3, Info } from 'lucide-react';
import { requireMember } from '../../../lib/access';
import { projectPanelHref, showProjectDate } from '../../../lib/project';
import { decisionGuidance, decisionKinds, decisionSummary } from '../../../lib/project-decisions';
import { londonTime } from '../../../lib/studio-time';
import { Shell } from '../../shell';
import styles from '../projects.module.css';

export const dynamic = 'force-dynamic';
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
  searchParams: Promise<{ page?: string; filter?: string }>
}) {
  const { db, owner } = await requireMember();
  const params = await searchParams;
  const number = params.page && /^\d{1,6}$/.test(params.page) ? Number(params.page) : 0;
  const filter: Filter = params.filter === 'blocking' || params.filter === 'overdue' ? params.filter : 'all';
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

  return <Shell active="projects" owner={owner}>
    <header className="page-heading">
      <div>
        <Link className="text-link project-return" href="/projects"><ArrowLeft size={15} aria-hidden /> Projects</Link>
        <h1>Open decisions<span className="period">.</span></h1>
        <p>Design choices and scope changes still awaiting an outcome. Blockers come first.</p>
      </div>
    </header>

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
  </Shell>;
}
