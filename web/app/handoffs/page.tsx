import { requireMember } from '../../lib/access';
import type { Handoff } from '../../lib/handoffs';
import { Shell } from '../shell';
import { HandoffsView } from './view';

export const dynamic = 'force-dynamic';

export default async function Handoffs() {
  const { db, owner } = await requireMember();
  const { data, error } = await db.from('studio_handoffs')
    .select('id,chain_id,parent_id,source_task_id,task_id,hop,from_agent,to_agent,subject,message,payload,exception_reason,sensitive,status,created_by,created_at,accepted_at,completed_at')
    .order('created_at', { ascending: false }).limit(100);

  return <Shell active="handoffs" owner={owner}>
    <HandoffsView handoffs={(data ?? []) as Handoff[]} unavailable={Boolean(error)} />
  </Shell>;
}
