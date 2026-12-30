import { requireMember } from '../../lib/access';
import {
  mergeHandoffQuestions, type Handoff, type HandoffMapTask, type HandoffMapTasks, type HandoffTask
} from '../../lib/handoffs';
import { readLatestTaskQuestions, readWaitingTaskQuestions, type TaskQuestion } from '../../lib/task-questions';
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
  const rows = (data ?? []) as Handoff[];
  const taskIds = [...new Set(rows.flatMap((row) => [row.source_task_id, row.task_id])
    .filter((value): value is string => Boolean(value)))];
  let tasks: HandoffMapTasks = {};
  let tasksUnavailable = false;
  let latest: TaskQuestion[] = [];
  let questionsUnavailable = false;
  if (taskIds.length) {
    const { data: taskRows, error: taskError } = await db.from('studio_tasks')
      .select('id,title,status,agent,due_at,source_ref,source_email,result,draft_sections')
      .in('id', taskIds);
    tasksUnavailable = Boolean(taskError);
    tasks = Object.fromEntries(((taskRows ?? []) as HandoffMapTask[])
      .map((task) => [task.id, task]));
    const { questions, error: questionError } = await readLatestTaskQuestions(db, taskIds);
    questionsUnavailable = questionError;
    latest = Object.values(questions);

    // The outcome needs the email draft, the document and the chat message.
    const [documents, messages, outbox] = await Promise.all([
      db.from('studio_documents').select('id,title,source_task').in('source_task', taskIds),
      db.from('studio_chat_messages').select('id,task_id').in('task_id', taskIds),
      db.from('studio_outbox').select('task_id,status').in('task_id', taskIds)
        .order('approved_at', { ascending: false })
    ]);
    const docs = (documents.data ?? []) as { id: string; title: string; source_task: string | null }[];
    const bodies = new Map<string, string>();
    if (docs.length) {
      const { data: revisions } = await db.from('studio_document_revisions')
        .select('document_id,revision,body').in('document_id', docs.map((doc) => doc.id))
        .order('revision', { ascending: false });
      for (const revision of (revisions ?? []) as { document_id: string; revision: number; body: string }[]) {
        if (!bodies.has(revision.document_id)) bodies.set(revision.document_id, revision.body);
      }
    }
    const chatByTask = new Map<string, string>();
    for (const message of (messages.data ?? []) as { id: string; task_id: string | null }[]) {
      if (message.task_id && !chatByTask.has(message.task_id)) chatByTask.set(message.task_id, message.id);
    }
    const mailByTask = new Map<string, string>();
    for (const mail of (outbox.data ?? []) as { task_id: string | null; status: string }[]) {
      if (mail.task_id && !mailByTask.has(mail.task_id)) mailByTask.set(mail.task_id, mail.status);
    }
    const docByTask = new Map<string, { id: string; title: string; body: string }>();
    for (const doc of docs) {
      if (doc.source_task && !docByTask.has(doc.source_task)) {
        docByTask.set(doc.source_task, { id: doc.id, title: doc.title, body: bodies.get(doc.id) ?? '' });
      }
    }
    const extra: Record<string, HandoffTask> = {};
    for (const [id, task] of Object.entries(tasks) as [string, HandoffTask][]) {
      extra[id] = {
        ...task,
        chat_message_id: chatByTask.get(id) ?? null,
        mail_status: mailByTask.get(id) ?? null,
        document: docByTask.get(id) ?? null
      };
    }
    tasks = extra;
  }
  // A task with only a question has no handoff, so it is not in the list above.
  const { questions: waiting, error: waitingError } = await readWaitingTaskQuestions(db);
  questionsUnavailable = questionsUnavailable || waitingError;
  const merged = mergeHandoffQuestions(tasks, latest, waiting);

  return <Shell active="handoffs" owner={owner}>
    <RefreshWorkspace />
    <HandoffsView handoffs={rows} tasks={merged.tasks} questions={merged.questions} owner={owner}
      unavailable={Boolean(error || questionsUnavailable)} tasksUnavailable={tasksUnavailable}
      initialHopId={params.hop && uuidPattern.test(params.hop) ? params.hop : null}
      initialChainId={params.chain && uuidPattern.test(params.chain) ? params.chain : null} />
  </Shell>;
}
