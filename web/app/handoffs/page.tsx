import { requireMember } from '../../lib/access';
import type { Handoff, HandoffTaskPreview } from '../../lib/handoffs';
import { RefreshWorkspace } from '../refresh-workspace';
import { Shell } from '../shell';
import { HandoffsView } from './view';

export const dynamic = 'force-dynamic';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function Handoffs({ searchParams }: {
  searchParams: Promise<{ hop?: string; chain?: string }>;
}) {
  const { db, owner } = await requireMember();
  const params = await searchParams;
  const { data, error } = await db.from('studio_handoffs')
    .select('id,chain_id,parent_id,source_task_id,task_id,hop,from_agent,to_agent,subject,message,payload,exception_reason,sensitive,status,created_by,created_at,accepted_at,completed_at')
    .order('created_at', { ascending: false }).limit(100);
  const handoffs = (data ?? []) as Handoff[];

  const taskIds = [...new Set(handoffs.flatMap((row) => [row.source_task_id, row.task_id])
    .filter((id): id is string => Boolean(id)))];
  let tasks: Record<string, HandoffTaskPreview> = {};
  let tasksError: unknown = null;
  if (taskIds.length) {
    const result = await db.from('studio_tasks').select('id,title,status,agent,due_at').in('id', taskIds);
    tasksError = result.error;
    tasks = Object.fromEntries(((result.data ?? []) as HandoffTaskPreview[]).map((task) => [task.id, task]));
  }

  return <Shell active="handoffs" owner={owner}>
    <RefreshWorkspace />
    <HandoffsView handoffs={handoffs} unavailable={Boolean(error)} owner={owner}
      tasks={tasks} tasksUnavailable={Boolean(tasksError)}
      initialHopId={params.hop && uuidPattern.test(params.hop) ? params.hop : null}
      initialChainId={params.chain && uuidPattern.test(params.chain) ? params.chain : null} />
  </Shell>;
}
