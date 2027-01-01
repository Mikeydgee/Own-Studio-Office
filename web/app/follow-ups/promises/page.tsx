import Link from 'next/link';
import { notFound } from 'next/navigation';
import { SectionTabs } from '../../daybook/SectionTabs';
import { requireMember } from '../../../lib/access';
import { promiseLabels, type PromiseState } from '../../../lib/client-promises';
import { showProjectDate } from '../../../lib/project';
import { team, type Agent } from '../../../lib/studio';
import { Shell } from '../../shell';

export const dynamic = 'force-dynamic';
type DuePromise = {
  id: string; project_id: string; project_title: string; title: string; next_step: string; due_on: string; state: PromiseState;
  state_note: string | null; assignee_agent: Agent | null; assignee_label: string | null; assignee_unavailable: boolean; total: number;
};

export default async function PromisesDue({ searchParams }: { searchParams: Promise<{page?: string}> }) {
  const { db, owner } = await requireMember();
  if (!owner) notFound();
  const { page: input } = await searchParams;
  const page = input && /^[1-9]\d{0,3}$/.test(input) ? Number(input) : 1;
  const { data, error } = await db.rpc('studio_client_promise_due', { p_offset: (page - 1) * 25 });
  const rows = (data ?? []) as DuePromise[];
  const shown = rows[0]?.total ?? 0;
  return <Shell active="projects" owner>
    <header className="page-heading"><div>
      <Link className="text-link" href="/follow-ups">Back to follow-ups</Link>
      <h1>Due and blocked client promises<span className="period" aria-hidden="true" /></h1>
      <p>Projects with a promise due, blocked, needing confirmation or requiring reassignment.</p>
    </div></header>
    <SectionTabs section="projects" active="promises" owner={owner} />
    <section className="panel project-card" aria-label="Client promise exceptions"><div className="project-card-body">
      {error ? <p role="status">Client promises unavailable. Retry before relying on this list.</p>
        : rows.length ? <ul className="enquiry-list">{rows.map((row) => <li key={row.id}>
          <Link className="text-link" href={`/projects/${row.project_id}/promises?promise=${row.id}#promise-${row.id}`}>{row.title}</Link>
          <p>{row.project_title} · Due {showProjectDate(row.due_on)} · {promiseLabels[row.state]}</p>
          <p>{row.next_step}</p>
          <small>{row.assignee_unavailable ? 'Reassignment needed' : row.assignee_agent ? team[row.assignee_agent].name : row.assignee_label ?? 'Named studio member'}</small>
          {row.state_note && <p className="muted">{row.state_note}</p>}
        </li>)}</ul>
        : <p>{page === 1 ? 'No due or blocked promises.' : 'No more matching promises.'}</p>}
    </div></section>
    {!error && (page > 1 || shown > page * 25) && <nav className="filters" aria-label="Promise exception pages">
      {page > 1 && <Link href={`?page=${page - 1}`}>Previous page</Link>}
      <span>Page {page}</span>
      {shown > page * 25 && <Link href={`?page=${page + 1}`}>Next page</Link>}
    </nav>}
  </Shell>;
}
