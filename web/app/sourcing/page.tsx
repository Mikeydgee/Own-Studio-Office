import { requireMember } from '../../lib/access';
import type { SourcingItem, SourcingProject } from '../../lib/sourcing';
import { Shell } from '../shell';
import { SourcingView } from './view';

export const dynamic = 'force-dynamic';

export default async function Sourcing({ searchParams }: {
  searchParams: Promise<{ notice?: string; project?: string }>;
}) {
  const { db, owner } = await requireMember();
  const { notice, project } = await searchParams;
  const [projects, items, links] = await Promise.all([
    db.from('studio_projects').select('id,title').order('updated_at', { ascending: false }).limit(200),
    db.from('studio_sourcing_items')
      .select('id,project_id,room,title,url,image_url,supplier,price_pence,lead_time,status,order_ref,client_note,decided_at,decided_by_name,created_at')
      .order('created_at', { ascending: false }).limit(500),
    owner ? db.from('studio_sourcing_links').select('project_id,expires_at').gt('expires_at', new Date().toISOString()) : null
  ]);

  return <Shell active="sourcing" owner={owner}>
    <SourcingView
      projects={(projects.data ?? []) as SourcingProject[]}
      items={(items.data ?? []) as SourcingItem[]}
      links={(links?.data ?? []) as { project_id: string; expires_at: string }[]}
      owner={owner}
      notice={notice}
      focus={project}
      unavailable={Boolean(projects.error || items.error || links?.error)}
    />
  </Shell>;
}
