import Link from 'next/link';
import { requireMember } from '../../lib/access';
import {
  parseSourcingFilter, parseSourcingPanel, sourcingToday, type SourcingDecisionOption, type SourcingItem,
  type SourcingProject
} from '../../lib/sourcing';
import { isEnquiryId } from '../../lib/studio';
import { Shell } from '../shell';
import { SourcingView } from './view';
import { readProjectProcurement, sourcingItemFields } from './scoped-read';
import { SourcingRolloutPage, isSourcingRolloutView } from './rollout-page';

export const dynamic = 'force-dynamic';

export default async function Sourcing({ searchParams }: {
  searchParams: Promise<{
    notice?: string; project?: string; page?: string; voidedPage?: string; view?: string; requirement?: string;
    item?: string; filter?: string; panel?: string; add?: string;
  }>;
}) {
  const params = await searchParams;
  if (isSourcingRolloutView(params.view)) {
    return <SourcingRolloutPage view={params.view} params={params} />;
  }
  const { db, owner } = await requireMember();
  const { notice, project, page, voidedPage } = params;
  const filter = parseSourcingFilter(params.filter);
  const openItem = isEnquiryId(params.item) ? params.item : undefined;
  const requestedPanel = parseSourcingPanel(params.panel) ?? (params.add === '1' ? 'add' : null);

  if (project !== undefined) {
    const scoped = await readProjectProcurement(db, { project, page, voidedPage, owner });
    if (scoped.status === 'visible') {
      const decisionRows = new Map(
        [...scoped.decisionOptions, ...(scoped.linkedDecisions ?? [])].map((row) => [row.id, row] as const)
      );
      return <Shell active="sourcing" owner={owner}>
        <SourcingView
          projects={[scoped.project]}
          items={scoped.active.rows ?? []}
          decisions={[...decisionRows.values()]}
          links={scoped.links ?? []}
          owner={owner}
          notice={notice}
          focus={isEnquiryId(project) ? project : undefined}
          filter={filter}
          openItemId={openItem}
          panel={requestedPanel}
          today={sourcingToday()}
          scoped={scoped}
          errors={{
            projects: false,
            items: scoped.active.rows === null,
            decisions: scoped.linkedDecisions === null,
            links: scoped.links === null
          }}
        />
      </Shell>;
    }
    return <Shell active="sourcing" owner={owner}>
      <section className="panel"><div className="empty">
        <h1>Project procurement unavailable<span className="period" aria-hidden="true" /></h1>
        <p>{scoped.status === 'missing' ? 'This project could not be opened.' : 'The Desk could not check this project. Refresh to try again.'}</p>
        <Link className="text-link" href="/sourcing">View all procurement</Link>
      </div></section>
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
      .order('created_at', { ascending: false }).limit(1000),
    owner ? db.from('studio_sourcing_links').select('project_id,expires_at').is('revoked_at', null).gt('expires_at', new Date().toISOString()) : null
  ]);
  const focus = isEnquiryId(params.project) ? params.project : undefined;

  return <Shell active="sourcing" owner={owner}>
    <SourcingView
      projects={(projects.data ?? []) as SourcingProject[]}
      items={(items.data ?? []) as SourcingItem[]}
      decisions={(decisions.data ?? []) as SourcingDecisionOption[]}
      links={(links?.data ?? []) as { project_id: string; expires_at: string }[]}
      owner={owner}
      notice={notice}
      focus={focus}
      filter={filter}
      openItemId={openItem}
      panel={requestedPanel}
      today={sourcingToday()}
      errors={{
        projects: Boolean(projects.error),
        items: Boolean(items.error),
        decisions: Boolean(decisions.error),
        links: Boolean(links?.error)
      }}
    />
  </Shell>;
}
