import { team, type Agent } from './studio.ts';

export const teamKinds = ['order', 'request', 'reply', 'handoff', 'status', 'decision', 'question', 'answer'] as const;
export type TeamKind = typeof teamKinds[number];

export const teamActors = ['owner', 'michael', 'pam', 'meredith', 'oscar', 'nick', 'iris', 'angela', 'system'] as const;
export type TeamActor = typeof teamActors[number];

export const teamBodyLimit = 4000;
export const teamThreadLimit = 400;

export const teamKindLabel: Record<TeamKind, string> = {
  order: 'Order', request: 'Request', reply: 'Reply', handoff: 'Handoff', status: 'Status',
  decision: 'Decision', question: 'Question', answer: 'Answer'
};

export interface TeamMessage {
  id: string;
  task_id: string | null;
  thread_id: string;
  kind: TeamKind;
  from_actor: TeamActor;
  to_actor: TeamActor | 'all' | null;
  subject: string | null;
  body: string;
  facts: Record<string, unknown>;
  source: string;
  created_at: string;
}

export interface TeamTaskInfo {
  id: string;
  title: string;
  status: string;
  agent: string;
  project_id: string | null;
  project: string | null;
}

export interface TeamThread {
  id: string;
  title: string;
  taskId: string | null;
  taskStatus: string | null;
  agent: string | null;
  lastAt: string;
  count: number;
  needsJohn: boolean;
  projects: string[];
}

export interface TeamData {
  messages: TeamMessage[];
  tasks: Record<string, TeamTaskInfo>;
  waiting: string[];
  readAt: string | null;
  threads: TeamThread[];
}

export interface TeamFilters {
  agent?: string;
  kind?: string;
  threadId?: string;
  needsJohn?: boolean;
  search?: string;
  from?: string;
  to?: string;
  unreadOnly?: boolean;
  readAt?: string | null;
  followed?: string[];
}

export const actorName = (actor: string | null | undefined) => {
  if (!actor) return 'Everyone';
  if (actor === 'owner') return 'John';
  if (actor === 'all') return 'All agents';
  if (actor === 'system') return 'Desk';
  return Object.hasOwn(team, actor) ? team[actor as Agent].name : actor;
};

export const actorRole = (actor: string | null | undefined) => {
  if (!actor || actor === 'owner' || actor === 'system' || actor === 'all') return '';
  return Object.hasOwn(team, actor) ? team[actor as Agent].role : '';
};

const londonDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit'
});

/** The London date of a message, as YYYY-MM-DD, so date filters match the desk clock. */
export function teamDay(iso: string) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : londonDay.format(date);
}

export function messageNeedsJohn(message: TeamMessage, tasks: Record<string, TeamTaskInfo>, waiting: string[]) {
  if (!message.task_id) return false;
  if (message.kind === 'question') return waiting.includes(message.task_id);
  if (message.kind === 'answer') return false;
  const task = tasks[message.task_id];
  if (!task) return false;
  return task.status === 'failed' || task.status === 'review';
}

export function buildTeamThreads(messages: TeamMessage[], tasks: Record<string, TeamTaskInfo>, waiting: string[]): TeamThread[] {
  const byThread = new Map<string, TeamMessage[]>();
  for (const message of messages) {
    const list = byThread.get(message.thread_id);
    if (list) list.push(message);
    else byThread.set(message.thread_id, [message]);
  }
  const threads: TeamThread[] = [];
  for (const [id, list] of byThread) {
    const ordered = [...list].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
    const firstTask = ordered.map((message) => message.task_id).find((taskId): taskId is string => Boolean(taskId && tasks[taskId]));
    const task = firstTask ? tasks[firstTask] : null;
    const manual = ordered.find((message) => message.subject);
    const latest = ordered[ordered.length - 1];
    const projects = [...new Set(ordered
      .map((message) => (message.task_id ? tasks[message.task_id]?.project : null))
      .filter((name): name is string => Boolean(name)))];
    threads.push({
      id,
      title: task?.title || manual?.subject || ordered[0].subject || 'Thread',
      taskId: firstTask ?? null,
      taskStatus: task?.status ?? null,
      agent: task?.agent ?? null,
      lastAt: latest.created_at,
      count: ordered.length,
      needsJohn: ordered.some((message) => messageNeedsJohn(message, tasks, waiting)),
      projects
    });
  }
  return threads.sort((a, b) => b.lastAt.localeCompare(a.lastAt));
}

export function filterTeamMessages(
  messages: TeamMessage[], filters: TeamFilters, tasks: Record<string, TeamTaskInfo>, waiting: string[]
) {
  const term = (filters.search ?? '').trim().toLowerCase();
  const followed = filters.followed && filters.followed.length ? new Set(filters.followed) : null;
  return messages.filter((message) => {
    if (filters.agent && filters.agent !== 'all') {
      if (filters.agent === 'owner') {
        if (message.from_actor !== 'owner') return false;
      } else if (message.from_actor !== filters.agent && message.to_actor !== filters.agent) {
        return false;
      }
    }
    if (filters.kind && filters.kind !== 'all' && message.kind !== filters.kind) return false;
    if (filters.threadId && message.thread_id !== filters.threadId) return false;
    if (filters.needsJohn && !messageNeedsJohn(message, tasks, waiting)) return false;
    if (filters.unreadOnly && (message.from_actor === 'owner'
      || (filters.readAt && message.created_at <= filters.readAt))) return false;
    if (followed && !followed.has(message.thread_id)) return false;
    if (filters.from && teamDay(message.created_at) < filters.from) return false;
    if (filters.to && teamDay(message.created_at) > filters.to) return false;
    if (term) {
      const haystack = `${message.body} ${message.subject ?? ''} ${actorName(message.from_actor)} ${actorName(message.to_actor)}`.toLowerCase();
      if (!haystack.includes(term)) return false;
    }
    return true;
  });
}

/** Messages that are new since the owner last opened the room. */
export function unreadTeamCount(messages: TeamMessage[], readAt: string | null) {
  return messages.filter((message) => message.from_actor !== 'owner'
    && (!readAt || message.created_at > readAt)).length;
}

/** Facts worth showing under a message, with plain labels. */
export function teamFactLines(facts: Record<string, unknown>): string[] {
  if (!facts || typeof facts !== 'object') return [];
  const lines: string[] = [];
  const text = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value));
  if (typeof facts.nextAction === 'string' && facts.nextAction.trim()) lines.push(`Next step: ${facts.nextAction.trim()}`);
  if (Array.isArray(facts.missing) && facts.missing.length) {
    lines.push(`Missing: ${facts.missing.filter((item) => typeof item === 'string' && item.trim()).join('; ')}`);
  }
  if (typeof facts.handoffTo === 'string' && facts.handoffTo) lines.push(`Hands on to ${actorName(facts.handoffTo)}`);
  if (typeof facts.status === 'string' && facts.status) lines.push(`Task state: ${facts.status}`);
  const known = new Set(['nextAction', 'missing', 'handoffTo', 'status']);
  for (const [key, value] of Object.entries(facts)) {
    if (known.has(key) || value === null || value === undefined || value === '') continue;
    lines.push(`${key}: ${text(value)}`.slice(0, 500));
  }
  return lines.slice(0, 10);
}

/** A short task title from an owner message. */
export function teamOrderTitle(body: string) {
  const line = body.trim().split(/\r?\n/)[0]?.trim() ?? '';
  return (line || 'Order from John').slice(0, 80);
}
