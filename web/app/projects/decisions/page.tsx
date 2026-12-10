import Link from 'next/link';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { requireMember } from '../../../lib/access';
import { showProjectDate } from '../../../lib/project';
import { decisionKinds } from '../../../lib/project-decisions';
import { londonTime } from '../../../lib/studio-time';
import { Shell } from '../../shell';

export const dynamic = 'force-dynamic';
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

export default async function DecisionsPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const { db, owner } = await requireMember();
  const { page } = await searchParams;
  const number = page && /^\d{1,6}$/.test(page) ? Number(page) : 0;
  const start = number * pageSize;
  const today = londonTime().date;
  const { data, error } = await db.from('studio_project_decisions')
    .select('id,title,kind,needed_by,blocks_work,project_id,project:studio_projects!inner(title)').eq('status', 'open')
    .order('blocks_work', { ascending: false }).order('needed_by', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: false }).order('id', { ascending: false }).range(start, start + pageSize)
    .overrideTypes<Row[], { merge: false }>();
  const rows = data ?? [];
  return <Shell active="projects" owner={owner}>
    <header className="page-heading"><div>
      <Link className="text-link project-return" href="/projects"><ArrowLeft size={15} aria-hidden /> Projects</Link>
      <h1>Open decisions<span className="period">.</span></h1>
      <p>Design choices and scope changes still awaiting an outcome.</p>
    </div></header>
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
  </Shell>;
}
