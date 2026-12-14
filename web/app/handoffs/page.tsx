import { requireMember } from '../../lib/access';
import type { Handoff, HandoffMapTask, HandoffMapTasks } from '../../lib/handoffs';
import { latestTaskQuestions, type TaskQuestion } from '../../lib/task-questions';
import { Shell } from '../shell';
import { HandoffsView } from './view';

export const dynamic = 'force-dynamic';

export default async function Handoffs() {
  const { db, owner } = await requireMember();
  const { data, error } = await db.from('studio_handoffs')
    .select('id,chain_id,parent_id,source_task_id,task_id,hop,from_agent,to_agent,subject,message,payload,exception_reason,sensitive,status,created_by,created_at,accepted_at,completed_at')
    .order('created_at', { ascending: false }).limit(100);
  const rows = (data ?? []) as Handoff[];
  const taskIds = [...new Set(rows.flatMap((row) => [row.source_task_id, row.task_id])
    .filter((value): value is string => Boolean(value)))];
  let tasks: HandoffMapTasks = {};
  let questions: TaskQuestion[] = [];
  let questionsUnavailable = false;
  if (taskIds.length) {
    const { data: taskRows } = await db.from('studio_tasks')
      .select('id,title,status,agent').in('id', taskIds);
    tasks = Object.fromEntries(((taskRows ?? []) as HandoffMapTask[])
      .map((task) => [task.id, task]));
    const { data: questionRows, error: questionError } = await db.from('studio_task_questions')
      .select('id,task_id,asked_by,question,status,answer,asked_at,answered_at')
      .in('task_id', taskIds).order('asked_at', { ascending: false }).limit(200);
    questionsUnavailable = Boolean(questionError);
    questions = Object.values(latestTaskQuestions((questionRows ?? []) as TaskQuestion[]));
  }

  return <Shell active="handoffs" owner={owner}>
    <HandoffsView handoffs={rows} tasks={tasks} questions={questions} unavailable={Boolean(error || questionsUnavailable)} />
  </Shell>;
}
