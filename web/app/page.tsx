import { requireMember } from '../lib/access';
import { modelConfigured, outboundConfigured } from '../lib/config';
import type { Mail, Task } from '../lib/studio';
import { Dashboard, type DashboardParams } from './dashboard';
import { RefreshToday } from './refresh-today';
import { Shell } from './shell';

export const dynamic = 'force-dynamic';

export default async function Today({ searchParams }: { searchParams: Promise<DashboardParams> }) {
  const { db, owner } = await requireMember();
  const params = await searchParams;
  const [tasks, selected, mail] = await Promise.all([
    db.from('studio_tasks').select('id,title,detail,lane,agent,status,due_at,result,draft_sections,source_ref,source_email,created_at,project_id')
      .neq('status', 'done').order('created_at', { ascending: false }).limit(100),
    params.task && /^[\da-f-]{36}$/i.test(params.task)
      ? db.from('studio_tasks').select('id,title,detail,lane,agent,status,due_at,result,draft_sections,source_ref,source_email,inbound_message_id,created_at,project_id').eq('id', params.task).maybeSingle()
      : null,
    owner && params.task && /^[\da-f-]{36}$/i.test(params.task)
      ? db.from('studio_outbox').select('task_id,recipient,subject,body,status').eq('task_id', params.task)
      : null
  ]);
  const queue = (tasks.data ?? []) as Task[];
  const selectedTask = selected?.data as Task | null | undefined;
  if (selectedTask && !queue.some((task) => task.id === selectedTask.id)) queue.push(selectedTask);
  return <Shell active="today" owner={owner}>
    <RefreshToday />
    <Dashboard tasks={queue} mail={(mail?.data ?? []) as Mail[]} owner={owner} params={params}
      model={modelConfigured()} outbound={owner && outboundConfigured()} unavailable={Boolean(tasks.error || selected?.error || mail?.error)} />
  </Shell>;
}
