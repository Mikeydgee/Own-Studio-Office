import { requireMember } from '../../lib/access';
import { mergeHandoffQuestions, type Handoff, type HandoffMapTask, type HandoffMapTasks } from '../../lib/handoffs';
import { readLatestTaskQuestions, readWaitingTaskQuestions, type TaskQuestion } from '../../lib/task-questions';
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
  let latest: TaskQuestion[] = [];
  let questionsUnavailable = false;
  if (taskIds.length) {
    const { data: taskRows } = await db.from('studio_tasks')
      .select('id,title,status,agent').in('id', taskIds);
    tasks = Object.fromEntries(((taskRows ?? []) as HandoffMapTask[])
      .map((task) => [task.id, task]));
    const { questions, error: questionError } = await readLatestTaskQuestions(db, taskIds);
    questionsUnavailable = questionError;
    latest = Object.values(questions);
  }
  // A task with only a question has no handoff, so it is not in the list above.
  const { questions: waiting, error: waitingError } = await readWaitingTaskQuestions(db);
  questionsUnavailable = questionsUnavailable || waitingError;
  const merged = mergeHandoffQuestions(tasks, latest, waiting);

  return <Shell active="handoffs" owner={owner}>
    <HandoffsView handoffs={rows} tasks={merged.tasks} questions={merged.questions}
      unavailable={Boolean(error || questionsUnavailable)} />
  </Shell>;
}
