import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buildTeamThreads, type TeamData, type TeamMessage, type TeamTaskInfo } from './team.ts';
import type { Agent } from './studio.ts';

const messageColumns = 'id,task_id,thread_id,kind,from_actor,to_actor,subject,body,facts,source,created_at';

/** Read the room, the task titles and the waiting questions for the owner. */
export async function readTeam(db: SupabaseClient): Promise<{ data: TeamData; error: boolean }> {
  const [messagesResult, readResult] = await Promise.all([
    db.from('studio_team_messages').select(messageColumns)
      .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(400),
    db.from('studio_team_reads').select('last_read_at').maybeSingle()
  ]);
  const error = Boolean(messagesResult.error);
  const messages = [...((messagesResult.data ?? []) as TeamMessage[])].reverse();
  const taskIds = [...new Set(messages.map((message) => message.task_id).filter((id): id is string => Boolean(id)))];
  const tasks: Record<string, TeamTaskInfo> = {};
  let waiting: string[] = [];
  if (taskIds.length) {
    const { data: taskRows } = await db.from('studio_tasks')
      .select('id,title,status,agent,project_id').in('id', taskIds);
    const rows = (taskRows ?? []) as { id: string; title: string; status: string; agent: string; project_id: string | null }[];
    const projectIds = [...new Set(rows.map((row) => row.project_id).filter((id): id is string => Boolean(id)))];
    const projects = new Map<string, string>();
    if (projectIds.length) {
      const { data: projectRows } = await db.from('studio_projects').select('id,title').in('id', projectIds);
      for (const row of (projectRows ?? []) as { id: string; title: string }[]) projects.set(row.id, row.title);
    }
    for (const row of rows) {
      tasks[row.id] = { ...row, project: row.project_id ? projects.get(row.project_id) ?? null : null };
    }
    const { data: questionRows } = await db.from('studio_task_questions')
      .select('task_id').eq('status', 'waiting').in('task_id', taskIds);
    waiting = [...new Set(((questionRows ?? []) as { task_id: string }[]).map((row) => row.task_id))];
  }
  const readAt = typeof readResult.data?.last_read_at === 'string' ? readResult.data.last_read_at : null;
  return {
    data: { messages, tasks, waiting, readAt, threads: buildTeamThreads(messages, tasks, waiting) },
    error
  };
}

/** Save the decision note the worker made at this step. One note per task. */
export async function recordTeamDecision(db: SupabaseClient, input: {
  taskId: string; agent: Agent; subject: string; body: string; facts?: Record<string, unknown>;
}) {
  const body = input.body.trim().slice(0, 8000);
  if (!body) return;
  try {
    const { data: thread } = await db.rpc('studio_team_thread', { target: input.taskId });
    const threadId = typeof thread === 'string' ? thread : input.taskId;
    const { error } = await db.from('studio_team_messages').insert({
      task_id: input.taskId,
      thread_id: threadId,
      kind: 'decision',
      from_actor: input.agent,
      to_actor: null,
      subject: input.subject.trim().slice(0, 160) || 'Decision',
      body,
      facts: input.facts ?? {},
      source: 'worker',
      source_id: input.taskId
    });
    if (error && error.code !== '23505') console.error('Studio Desk team decision note could not be saved');
  } catch {
    console.error('Studio Desk team decision note could not be saved');
  }
}
