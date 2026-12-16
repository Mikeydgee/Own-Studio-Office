import { requireMember } from '../../lib/access';
import { sourcingToday, type SourcingDecisionOption, type SourcingItem, type SourcingProject } from '../../lib/sourcing';
import { Shell } from '../shell';
import { SourcingView } from './view';

export const dynamic = 'force-dynamic';

export default async function Sourcing({ searchParams }: {
  searchParams: Promise<{ notice?: string; project?: string }>;
}) {
  const { db, owner } = await requireMember();
  const { notice, project } = await searchParams;
  const [projects, items, decisions, links] = await Promise.all([
    db.from('studio_projects').select('id,title').order('updated_at', { ascending: false }).limit(200),
    db.from('studio_sourcing_items')
      .select('id,project_id,room,title,url,image_url,supplier,price_pence,lead_time,quantity,finish,needed_on,expected_on,delivery_confirmed_on,committed_on,decision_id,status,order_ref,client_note,decided_at,decided_by_name,voided_at,voided_by,void_reason,created_at,terms_revision,decision_revision,decision_history:studio_sourcing_decisions(revision,source,outcome,actor,decided_at,shown_terms)')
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
      focus={project}
      today={sourcingToday()}
      unavailable={Boolean(projects.error || items.error || decisions.error || links?.error)}
    />
  </Shell>;
}
