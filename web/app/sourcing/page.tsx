import { requireMember } from '../../lib/access';
import {
  parseSourcingFilter, parseSourcingPanel, sourcingToday, type SourcingDecisionOption, type SourcingItem,
  type SourcingProject
} from '../../lib/sourcing';
import { isEnquiryId } from '../../lib/studio';
import { RefreshWorkspace } from '../refresh-workspace';
import { Shell } from '../shell';
import { SourcingView } from './view';

export const dynamic = 'force-dynamic';

export default async function Sourcing({ searchParams }: {
  searchParams: Promise<{
    notice?: string; project?: string; filter?: string; item?: string; panel?: string; add?: string;
  }>;
}) {
  const { db, owner } = await requireMember();
  const params = await searchParams;
  const [projects, items, decisions, links] = await Promise.all([
    db.from('studio_projects').select('id,title').order('updated_at', { ascending: false }).limit(200),
    db.from('studio_sourcing_items')
      .select('id,project_id,room,title,url,image_url,supplier,price_pence,lead_time,quantity,finish,needed_on,expected_on,delivery_confirmed_on,committed_on,decision_id,status,order_ref,client_note,decided_at,decided_by_name,voided_at,voided_by,void_reason,created_at')
      .order('created_at', { ascending: false }).limit(500),
    db.from('studio_project_decisions').select('id,project_id,title,status')
      .order('created_at', { ascending: false }).limit(1000),
    owner ? db.from('studio_sourcing_links').select('project_id,expires_at').gt('expires_at', new Date().toISOString()) : null
  ]);
  const focus = isEnquiryId(params.project) ? params.project : undefined;
  const openItem = isEnquiryId(params.item) ? params.item : undefined;
  const requestedPanel = parseSourcingPanel(params.panel) ?? (params.add === '1' ? 'add' : null);

  return <Shell active="sourcing" owner={owner}>
    <RefreshWorkspace />
    <SourcingView
      projects={(projects.data ?? []) as SourcingProject[]}
      items={(items.data ?? []) as SourcingItem[]}
      decisions={(decisions.data ?? []) as SourcingDecisionOption[]}
      links={(links?.data ?? []) as { project_id: string; expires_at: string }[]}
      owner={owner}
      notice={params.notice}
      focus={focus}
      filter={parseSourcingFilter(params.filter)}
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
