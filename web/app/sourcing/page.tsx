import Link from 'next/link';
import { requireMember } from '../../lib/access';
import { sourcingToday, type SourcingDecisionOption, type SourcingItem, type SourcingProject } from '../../lib/sourcing';
import { Shell } from '../shell';
import { SourcingView } from './view';
import { readProjectProcurement, sourcingItemFields } from './scoped-read';
import { SourcingRolloutPage, isSourcingRolloutView } from './rollout-page';

export const dynamic = 'force-dynamic';

export default async function Sourcing({ searchParams }: {
  searchParams: Promise<{ notice?: string; project?: string; page?: string; voidedPage?: string; view?: string; requirement?: string; item?: string }>;
}) {
  const params = await searchParams;
  if (isSourcingRolloutView(params.view)) {
    return <SourcingRolloutPage view={params.view} params={params} />;
  }
  const { db, owner } = await requireMember();
  const { notice, project, page, voidedPage } = params;
  if (project !== undefined) {
    const scoped = await readProjectProcurement(db, { project, page, voidedPage, owner });
    return <Shell active="sourcing" owner={owner}>
      {scoped.status === 'visible'
        ? <SourcingView projects={[scoped.project]} items={scoped.active.rows ?? []} decisions={scoped.decisionOptions}
          links={scoped.links ?? []} owner={owner} notice={notice} scoped={scoped} today={sourcingToday()} />
        : <section className="panel"><div className="empty">
          <h1>Project procurement unavailable<span className="period" aria-hidden="true" /></h1>
          <p>{scoped.status === 'missing' ? 'This project could not be opened.' : 'The Desk could not check this project. Refresh to try again.'}</p>
          <Link className="text-link" href="/sourcing">View all procurement</Link>
        </div></section>}
    </Shell>;
  }
  const [projects, items, decisions, links] = await Promise.all([
    db.from('studio_projects').select('id,title').order('updated_at', { ascending: false }).limit(200),
    db.from('studio_sourcing_items')
      .select(sourcingItemFields)
      .order('revision', { referencedTable: 'decision_history', ascending: false })
      .limit(5, { referencedTable: 'decision_history' })
      .order('created_at', { ascending: false }).limit(500),
    db.from('studio_project_decisions').select('id,project_id,title,status')
      .in('status', ['open', 'approved'])
      .order('created_at', { ascending: false }).limit(500),
    owner ? db.from('studio_sourcing_links').select('project_id,expires_at').gt('expires_at', new Date().toISOString()) : null
  ]);

  return <Shell active="sourcing" owner={owner}>
    <SourcingView
      projects={(projects.data ?? []) as SourcingProject[]}
      items={(items.data ?? []) as SourcingItem[]}
      decisions={(decisions.data ?? []) as SourcingDecisionOption[]}
      links={(links?.data ?? []) as { project_id: string; expires_at: string }[]}
      owner={owner}
      notice={notice}
      today={sourcingToday()}
      unavailable={Boolean(projects.error || items.error || decisions.error || links?.error)}
    />
  </Shell>;
}
