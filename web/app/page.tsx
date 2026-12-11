import { requireMember } from '../lib/access';
import { modelConfigured, outboundConfigured } from '../lib/config';
import type { Mail, Task } from '../lib/studio';
import { Dashboard, type DashboardParams } from './dashboard';
import { RefreshWorkspace } from './refresh-workspace';
import type { StudioEvent } from './task-history';
import type { StudioFile } from '../lib/intake-files';
import { Shell } from './shell';

export const dynamic = 'force-dynamic';

export default async function Today({ searchParams }: { searchParams: Promise<DashboardParams> }) {
  const { db, owner, uid } = await requireMember();
  const params = await searchParams;
  const [tasks, selected, mail, complete, history, files] = await Promise.all([
    db.from('studio_tasks').select('id,title,detail,lane,agent,status,due_at,result,draft_sections,source_ref,source_email,created_at,project_id')
      .neq('status', 'done').order('created_at', { ascending: false }).limit(100),
    params.task && /^[\da-f-]{36}$/i.test(params.task)
      ? db.from('studio_tasks').select('id,title,detail,lane,agent,status,due_at,result,draft_sections,source_ref,source_email,inbound_message_id,reopen_reason,created_at,project_id').eq('id', params.task).maybeSingle()
      : null,
    owner && params.task && /^[\da-f-]{36}$/i.test(params.task)
      ? db.from('studio_outbox').select('task_id,recipient,subject,body,status').eq('task_id', params.task)
      : null,
    params.filter === 'done' ? db.from('studio_tasks').select('id,title,lane,agent,status,due_at').eq('status', 'done')
      .order('closed_at', { ascending: false }).limit(100) : null,
    params.task && /^[\da-f-]{36}$/i.test(params.task) ? db.from('studio_events').select('id,task_id,actor,action,at,detail')
      .eq('task_id', params.task).order('at', { ascending: false }).limit(30) : null,
    params.task && /^[\da-f-]{36}$/i.test(params.task) ? db.from('studio_files').select('id,name,media_type,bytes')
      .eq('task_id', params.task).limit(5) : null
  ]);
  const selectedTask = selected?.data as Task | null | undefined;
  const queue = (tasks.data ?? []) as Task[];
  if (selectedTask) {
    const index = queue.findIndex((task) => task.id === selectedTask.id);
    if (index === -1) queue.push(selectedTask);
    else queue[index] = selectedTask;
  }
  return <Shell active="today" owner={owner}>
    <RefreshWorkspace />
    <Dashboard tasks={queue} complete={(complete?.data ?? []) as Task[]} history={(history?.data ?? []) as StudioEvent[]} viewer={uid}
      files={(files?.data ?? []) as StudioFile[]}
      mail={(mail?.data ?? []) as Mail[]} owner={owner} params={params}
      model={modelConfigured()} outbound={owner && outboundConfigured()} unavailable={Boolean(tasks.error || selected?.error || mail?.error || complete?.error)} />
  </Shell>;
}
