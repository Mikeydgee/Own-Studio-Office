import type { SupabaseClient } from '@supabase/supabase-js';
import { handoffStepView, type HandoffStatus } from './handoffs.ts';
import { team, type Agent, type Status } from './studio.ts';
import type { TaskQuestionStatus } from './task-questions.ts';

export type FeedTone = 'action' | 'progress' | 'waiting' | 'done' | 'alert';
export type FeedKind = 'handoff' | 'question' | 'email' | 'task';

export interface FeedItem {
  id: string;
  kind: FeedKind;
  at: string;
  tone: FeedTone;
  /** The people in the message, or the desk that holds the work. */
  who: string;
  title: string;
  text: string;
  /** Plain words for what is happening or what the work waits on. */
  state: string;
  href: string | null;
}

/** What is holding work up right now. Zero values are not shown. */
export interface FeedBlockers {
  review: number;
  queue: number;
  failed: number;
  questions: number;
  mail: number;
}

export interface StudioFeed {
  items: FeedItem[];
  blockers: FeedBlockers;
}

export interface FeedHandoff {
  id: string;
  from_agent: Agent;
  to_agent: Agent;
  subject: string;
  message: string;
  status: HandoffStatus;
  created_at: string;
  task_id: string | null;
}

export interface FeedTask {
  id: string;
  title: string;
  agent: Agent;
  status: Status;
  source_ref: string | null;
  created_at?: string;
}

export interface FeedQuestion {
  id: string;
  task_id: string;
  asked_by: Agent;
  question: string;
  status: TaskQuestionStatus;
  answer: string | null;
  asked_at: string;
  answered_at: string | null;
}

export interface FeedMail {
  id: string;
  task_id: string | null;
  recipient: string;
  subject: string;
  status: 'queued' | 'sending' | 'sent' | 'attention';
  failure_reason: string | null;
  approved_at: string | null;
  sent_at: string | null;
}

export interface FeedEvent {
  id: string;
  task_id: string;
  action: string;
  detail: string;
  at: string;
}

export interface FeedSources {
  handoffs: FeedHandoff[];
  tasks: FeedTask[];
  questions: FeedQuestion[];
  mail: FeedMail[];
  events: FeedEvent[];
  /** Exact counts from the database, when the page only read a small list. */
  waitingQuestions?: number;
  attentionMail?: number;
}

export const feedLimit = 40;

// These actions already have a richer row in the feed: the handoff, the
// question or the email itself. Keeping them out avoids saying it twice.
const duplicateEvents = new Set([
  'Handoff sent', 'Handoff received', 'Question for Michael', 'Answer from Michael',
  'Email approved', 'Email sent', 'Email needs attention'
]);

function excerpt(value: string, limit: number) {
  const text = value.replace(/\s+/g, ' ').trim();
  return text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text;
}

function taskState(status: Status | undefined): { tone: FeedTone; state: string } | null {
  switch (status) {
    case 'review': return { tone: 'action', state: 'Waiting for your review' };
    case 'failed': return { tone: 'alert', state: 'Needs a check' };
    case 'running': return { tone: 'progress', state: 'In progress' };
    case 'queued': return { tone: 'waiting', state: 'In the queue' };
    case 'done': return { tone: 'done', state: 'Complete' };
    default: return null;
  }
}

/**
 * Build one live wire from the handoff, question, email and task rows. The
 * newest item comes first. Each item says what is happening or who holds it up.
 */
export function buildStudioFeed(sources: FeedSources): StudioFeed {
  const tasks = new Map(sources.tasks.map((task) => [task.id, task]));
  const items: FeedItem[] = [];

  for (const row of sources.handoffs) {
    const task = row.task_id ? tasks.get(row.task_id) : undefined;
    const view = handoffStepView(row, task);
    items.push({
      id: `handoff:${row.id}`, kind: 'handoff', at: row.created_at, tone: view.tone,
      who: `${team[row.from_agent].name} → ${team[row.to_agent].name}`,
      title: row.subject, text: excerpt(row.message, 220), state: view.label,
      href: row.task_id ? `/?task=${row.task_id}#review` : null
    });
  }

  for (const row of sources.questions) {
    const task = row.task_id ? tasks.get(row.task_id) : undefined;
    const waiting = row.status === 'waiting';
    items.push({
      id: `question:${row.id}`, kind: 'question',
      at: waiting ? row.asked_at : row.answered_at ?? row.asked_at,
      tone: waiting ? 'action' : 'done',
      who: `${team[row.asked_by].name} → Michael`,
      title: task?.title ?? 'Task question',
      text: waiting
        ? excerpt(row.question, 220)
        : `Q: ${excerpt(row.question, 100)} A: ${excerpt(row.answer ?? '', 100)}`,
      state: waiting ? 'Waiting on Michael' : 'Michael answered',
      href: `/?task=${row.task_id}#task-question`
    });
  }

  for (const row of sources.mail) {
    const task = row.task_id ? tasks.get(row.task_id) : undefined;
    const at = row.sent_at ?? row.approved_at ?? task?.created_at ?? '';
    if (!at) continue;
    const view: { tone: FeedTone; state: string } = row.status === 'attention'
      ? { tone: 'alert', state: 'Needs attention' }
      : row.status === 'sent' ? { tone: 'done', state: 'Sent' }
        : row.status === 'sending' ? { tone: 'progress', state: 'Sending' }
          : { tone: 'waiting', state: 'Queued to send' };
    items.push({
      id: `mail:${row.id}`, kind: 'email', at, tone: view.tone,
      who: 'Email', title: row.subject,
      text: row.status === 'attention'
        ? excerpt(row.failure_reason ?? 'Check the sending provider.', 220)
        : `To ${row.recipient}`,
      state: view.state,
      href: row.task_id ? `/?task=${row.task_id}#review` : null
    });
  }

  for (const row of sources.events) {
    if (duplicateEvents.has(row.action)) continue;
    const task = row.task_id ? tasks.get(row.task_id) : undefined;
    if (row.action === 'Task created' && task?.source_ref === 'handoff') continue;
    if (!task) continue;
    const current = taskState(task.status);
    let text: string;
    let who = team[task.agent].name;
    let tone: FeedTone = current?.tone ?? 'waiting';
    let state = current?.state ?? 'Update';
    switch (row.action) {
      case 'Task created': text = 'New task added to the desk.'; break;
      case 'Task queued': text = 'Task is back in the queue.'; break;
      case 'Draft started': text = `${who} started writing.`; tone = 'progress'; state = current?.state ?? 'In progress'; break;
      case 'Review ready': text = 'Draft is ready to check.'; break;
      case 'Task completed': text = 'Task marked complete.'; tone = 'done'; state = 'Complete'; break;
      case 'Draft failed': text = 'Automatic drafting failed. Open the task and try again.'; tone = 'alert'; state = 'Needs a check'; break;
      case 'Task reopened': text = 'Task was reopened.'; break;
      case 'Task reassigned':
        who = Object.hasOwn(team, row.detail) ? team[row.detail as Agent].name : who;
        text = `Assigned to ${who}.`;
        break;
      case 'Review date changed': text = 'Review date changed.'; break;
      case 'Task details edited': text = 'Task details were edited.'; break;
      default: continue;
    }
    items.push({
      id: `event:${row.id}`, kind: 'task', at: row.at, tone, who, title: task.title,
      text, state, href: `/?task=${row.task_id}#review`
    });
  }

  items.sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0));
  const blockers: FeedBlockers = {
    review: sources.tasks.filter((task) => task.status === 'review').length,
    queue: sources.tasks.filter((task) => task.status === 'queued' || task.status === 'running').length,
    failed: sources.tasks.filter((task) => task.status === 'failed').length,
    questions: sources.waitingQuestions ?? sources.questions.filter((question) => question.status === 'waiting').length,
    mail: sources.attentionMail ?? sources.mail.filter((row) => row.status === 'attention').length
  };
  return { items: items.slice(0, feedLimit), blockers };
}

const taskColumns = 'id,title,agent,status,source_ref,created_at';

/** Read the rows the feed needs with the signed-in member's own access. */
export async function readStudioFeed(db: SupabaseClient): Promise<{ feed: StudioFeed; error: boolean }> {
  const [openTasks, handoffs, questions, mail, events, waitingQuestions, attentionMail] = await Promise.all([
    db.from('studio_tasks').select(taskColumns).neq('status', 'done')
      .order('created_at', { ascending: false }).limit(200),
    db.from('studio_handoffs').select('id,from_agent,to_agent,subject,message,status,created_at,task_id')
      .order('created_at', { ascending: false }).limit(40),
    db.from('studio_task_questions').select('id,task_id,asked_by,question,status,answer,asked_at,answered_at')
      .order('asked_at', { ascending: false }).limit(30),
    db.from('studio_outbox').select('id,task_id,recipient,subject,status,failure_reason,approved_at,sent_at')
      .order('approved_at', { ascending: false }).limit(15),
    db.from('studio_events').select('id,task_id,action,detail,at')
      .order('at', { ascending: false }).limit(60),
    db.from('studio_task_questions').select('id', { count: 'exact', head: true }).eq('status', 'waiting'),
    db.from('studio_outbox').select('id', { count: 'exact', head: true }).eq('status', 'attention')
  ]);

  const taskMap = new Map<string, FeedTask>();
  for (const row of (openTasks.data ?? []) as FeedTask[]) taskMap.set(row.id, row);
  const missing = [...new Set([
    ...((handoffs.data ?? []) as FeedHandoff[]).map((row) => row.task_id),
    ...((events.data ?? []) as FeedEvent[]).map((row) => row.task_id)
  ].filter((id): id is string => Boolean(id) && !taskMap.has(id as string)))].slice(0, 100);
  if (missing.length) {
    const { data } = await db.from('studio_tasks').select(taskColumns).in('id', missing);
    for (const row of (data ?? []) as FeedTask[]) taskMap.set(row.id, row);
  }

  const feed = buildStudioFeed({
    handoffs: (handoffs.data ?? []) as FeedHandoff[],
    tasks: [...taskMap.values()],
    questions: (questions.data ?? []) as FeedQuestion[],
    mail: (mail.data ?? []) as FeedMail[],
    events: (events.data ?? []) as FeedEvent[],
    ...(typeof waitingQuestions.count === 'number' ? { waitingQuestions: waitingQuestions.count } : {}),
    ...(typeof attentionMail.count === 'number' ? { attentionMail: attentionMail.count } : {})
  });
  return {
    feed,
    error: Boolean(openTasks.error || handoffs.error || questions.error || mail.error || events.error)
  };
}
