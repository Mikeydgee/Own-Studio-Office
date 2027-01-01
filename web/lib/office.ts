import { londonTime } from './studio-time.ts';
import { lanes, studioDate, team, ukDate, type Agent, type Lane, type Task } from './studio.ts';

export type OfficeTask = Pick<Task, 'id' | 'title' | 'lane' | 'due_at'> & {
  status: Exclude<Task['status'], 'done'>;
  claimed_at: string | null;
  agent?: Agent;
  created_at?: string | null;
  detail?: string | null;
};

export interface OfficeWork {
  agent: Agent;
  open_tasks: number;
  task: OfficeTask;
  typical_draft_seconds: number | null;
}

export interface OfficeTiming {
  active: boolean;
  label: string;
  note: string;
}

export type OfficeTaskState = 'queued' | 'drafting' | 'review' | 'attention' | 'delayed';
export type OfficeDeskState = OfficeTaskState | 'idle' | 'unavailable';

export const officeStateLabels: Record<OfficeDeskState, string> = {
  idle: 'Idle',
  queued: 'Queued',
  drafting: 'Drafting',
  review: 'Ready for review',
  attention: 'Needs attention',
  delayed: 'Delayed',
  unavailable: 'Unavailable'
};

// Four or more open tasks for one role means that desk is overloaded.
export const officeOverloadAt = 4;

// Match the claim lease in studio_claim_task.
const leaseSeconds = 240;

function briefDuration(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  if (!minutes) return `${remainder} sec`;
  return remainder ? `${minutes} min ${remainder} sec` : `${minutes} min`;
}

export function draftTiming(claimedAt: string | null, typicalSeconds: number | null, now: Date) {
  const started = claimedAt ? Date.parse(claimedAt) : NaN;
  if (!Number.isFinite(started)) return { active: false, label: 'Draft delayed', note: 'Waiting for the worker to pick this up' };

  const elapsed = Math.max(0, (now.getTime() - started) / 1000);
  if (elapsed >= leaseSeconds) return { active: false, label: 'Draft delayed', note: 'Waiting for the worker to retry' };

  const elapsedNote = `${briefDuration(Math.floor(elapsed))} elapsed`;
  if (typicalSeconds === null) return { active: true, label: 'ETA pending', note: elapsedNote };
  const remaining = Math.ceil((typicalSeconds - elapsed) / 5) * 5;
  if (remaining <= 0) return { active: true, label: 'Taking longer than usual', note: elapsedNote };
  return { active: true, label: `About ${briefDuration(remaining)} left`, note: elapsedNote };
}

export function reviewOverdue(dueAt: string, now: Date) {
  return londonTime(new Date(dueAt)).date < londonTime(now).date;
}

/** Plain words for why a running task is delayed instead of drafting. */
export function draftDelayReason(claimedAt: string | null, now: Date) {
  const started = claimedAt ? Date.parse(claimedAt) : NaN;
  if (!Number.isFinite(started)) {
    return { short: 'the worker has not claimed it yet', full: 'The draft worker has not picked this draft up yet.' };
  }
  const elapsed = Math.max(0, (now.getTime() - started) / 1000);
  if (elapsed >= leaseSeconds) {
    return { short: 'past the 4-minute claim window', full: 'This draft passed the 4-minute claim window, so the worker will retry it.' };
  }
  return null;
}

const taskGuidance: Record<OfficeTaskState, { wait: string; nextStep: string }> = {
  queued: { wait: 'the draft worker', nextStep: 'Wait for the draft worker to pick it up.' },
  drafting: { wait: 'the draft in progress', nextStep: 'Review the draft when it is ready.' },
  delayed: { wait: 'the draft worker to retry', nextStep: 'Wait for the draft worker to retry.' },
  review: { wait: 'a studio decision', nextStep: 'Review the draft and mark it complete or change it.' },
  attention: { wait: 'a person to check the draft', nextStep: 'Open the task and review what failed by hand.' }
};

export interface OfficeItemView {
  task: OfficeTask;
  state: OfficeTaskState;
  stateLabel: string;
  wait: string;
  nextStep: string;
  timing: OfficeTiming | null;
  timingDetail: string | null;
  delayReason: string | null;
  overdue: boolean;
  overdueReview: boolean;
  ownerOnly: boolean;
}

function dueDateLabel(dueAt: string) {
  const date = new Date(dueAt);
  return Number.isFinite(date.getTime()) ? ukDate.format(date) : null;
}

/** Plain-English state, wait and next step for one task. */
export function officeItemView(task: OfficeTask, options: { typicalSeconds: number | null; now: Date; ownerOnly?: boolean }): OfficeItemView {
  const { typicalSeconds, now, ownerOnly = false } = options;
  let state: OfficeTaskState;
  let timing: OfficeTiming | null = null;
  if (task.status === 'running') {
    timing = draftTiming(task.claimed_at, typicalSeconds, now);
    state = timing.active ? 'drafting' : 'delayed';
  } else {
    state = task.status === 'failed' ? 'attention' : task.status;
  }
  const overdue = Boolean(task.due_at && reviewOverdue(task.due_at, now));
  const overdueReview = overdue && (state === 'review' || state === 'attention');
  const delay = state === 'delayed' ? draftDelayReason(task.claimed_at, now) : null;
  const text = taskGuidance[state];
  const nextStep = overdueReview ? 'Review this now. The review date has passed.' : text.nextStep;
  let timingDetail: string | null = null;
  if (state === 'drafting') {
    timingDetail = typicalSeconds === null
      ? 'No estimate yet. A role needs at least three completed drafts in the last 30 days.'
      : timing?.label === 'Taking longer than usual'
        ? 'Still drafting. The usual time for this role has passed.'
        : 'Estimate from this role’s recent drafts in the last 30 days.';
  } else if (state === 'delayed') {
    timingDetail = delay?.full ?? null;
  }
  return {
    task,
    state,
    stateLabel: officeStateLabels[state],
    wait: text.wait,
    nextStep,
    timing,
    timingDetail,
    delayReason: delay?.full ?? null,
    overdue,
    overdueReview,
    ownerOnly
  };
}

export interface OfficeDeskView {
  agent: Agent;
  name: string;
  role: string;
  openTasks: number;
  state: OfficeDeskState;
  stateLabel: string;
  statusLine: string;
  nextStep: string;
  current: OfficeItemView | null;
  items: OfficeItemView[];
  overloaded: boolean;
  idle: boolean;
  ownerOnly: boolean;
  needsOwnerReasons: string[];
  overdueCount: number;
  delayedCount: number;
  typicalDraftSeconds: number | null;
  timing: OfficeTiming | null;
  timingDetail: string | null;
}

function priorityOf(task: OfficeTask, now: Date) {
  if (task.status === 'running') return draftTiming(task.claimed_at, null, now).active ? 0 : 1;
  if (task.status === 'review') return 2;
  if (task.status === 'failed') return 3;
  return 4;
}

function timeOf(value?: string | null) {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

function earliestFirst(a: number | null, b: number | null) {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

function compareOfficeTasks(a: OfficeTask, b: OfficeTask, now: Date) {
  return priorityOf(a, now) - priorityOf(b, now)
    || earliestFirst(timeOf(a.due_at), timeOf(b.due_at))
    || earliestFirst(timeOf(a.created_at), timeOf(b.created_at))
    || a.id.localeCompare(b.id);
}

function deskStatusLine(state: OfficeDeskState, current: OfficeItemView | null, now: Date) {
  if (state === 'unavailable') return 'Work could not be loaded';
  if (state === 'idle' || !current) return 'No open work';
  switch (state) {
    case 'queued':
      return 'Waiting for the draft worker';
    case 'drafting':
      return current.timing?.label === 'ETA pending'
        ? 'Estimate not ready yet'
        : current.timing?.label ?? 'In progress';
    case 'delayed': {
      const short = draftDelayReason(current.task.claimed_at, now)?.short ?? 'waiting for the worker to retry';
      return short.charAt(0).toUpperCase() + short.slice(1);
    }
    case 'review': {
      const due = current.task.due_at ? dueDateLabel(current.task.due_at) : null;
      if (current.overdue) return due ? `Was due ${due}` : 'Review date has passed';
      return due ? `Review by ${due}` : 'No review date set';
    }
    case 'attention':
      return 'The draft needs a manual check';
    default:
      return officeStateLabels[state];
  }
}

function needsOwnerReasons(input: {
  ownerOnly: boolean; owner: boolean; openTasks: number; items: OfficeItemView[]; delayedCount: number;
}) {
  const reasons: string[] = [];
  if (input.ownerOnly && input.owner && input.openTasks > 0) {
    const actionable = input.items.some((item) =>
      item.state === 'review' || item.state === 'attention' || item.state === 'delayed');
    if (actionable) reasons.push('Finance work is owner-only and needs a decision');
  }
  if (input.delayedCount > 0) {
    reasons.push(input.owner ? 'Draft delayed — check the draft worker' : 'Draft delayed — tell the owner');
  }
  return reasons;
}

/**
 * Turn the visible work into one desk view per role. Staff never see the
 * finance desk, and every task list comes from rows already filtered by RLS.
 * When `openTasks` is omitted (the preview sample), each desk falls back to
 * the current task from the RPC row.
 */
export function buildOfficeDesks(input: {
  work: OfficeWork[];
  openTasks?: OfficeTask[] | null;
  owner: boolean;
  now: Date;
  unavailable?: boolean;
}): OfficeDeskView[] {
  const { work, openTasks, owner, now, unavailable = false } = input;
  const people = (Object.keys(team) as Agent[]).filter((agent) => owner || agent !== 'oscar');
  const workByAgent = new Map<Agent, OfficeWork>();
  for (const row of work) if (Object.hasOwn(team, row.agent)) workByAgent.set(row.agent, row);
  const list = Array.isArray(openTasks) ? openTasks : null;

  return people.map((agent) => {
    const { name, role } = team[agent];
    const row = workByAgent.get(agent);
    const ownerOnly = agent === 'oscar';
    const typical = row?.typical_draft_seconds ?? null;

    if (unavailable) {
      return {
        agent, name, role, openTasks: 0, state: 'unavailable', stateLabel: officeStateLabels.unavailable,
        statusLine: deskStatusLine('unavailable', null, now), nextStep: 'Refresh the page to try again.',
        current: null, items: [], overloaded: false, idle: false, ownerOnly,
        needsOwnerReasons: [], overdueCount: 0, delayedCount: 0,
        typicalDraftSeconds: null, timing: null, timingDetail: null
      };
    }

    const merged = new Map<string, OfficeTask>();
    if (row?.task) merged.set(row.task.id, row.task);
    if (list) {
      for (const task of list) {
        if (task.agent !== agent) continue;
        const fromWork = merged.get(task.id);
        merged.set(task.id, fromWork ? { ...fromWork, ...task } : task);
      }
    }
    const tasks = [...merged.values()].sort((a, b) => compareOfficeTasks(a, b, now));
    const items = tasks.map((task) => officeItemView(task, { typicalSeconds: typical, now, ownerOnly }));
    const current = items[0] ?? null;
    const idle = current === null;
    const state: OfficeDeskState = current ? current.state : 'idle';
    const open = Math.max(row?.open_tasks ?? 0, items.length);
    const delayedCount = items.filter((item) => item.state === 'delayed').length;
    const overdueCount = items.filter((item) => item.overdueReview).length;
    const nextStep = idle
      ? `Add a task for ${name} if this role should pick something up.`
      : current.state === 'delayed'
        ? (owner
          ? 'Wait for the worker to retry. If it stays delayed, check the draft worker in Integrations.'
          : 'Wait for the worker to retry. If it stays delayed, tell the owner.')
        : current.nextStep;

    return {
      agent, name, role, openTasks: open, state, stateLabel: officeStateLabels[state],
      statusLine: deskStatusLine(state, current, now), nextStep,
      current, items, overloaded: open >= officeOverloadAt, idle, ownerOnly,
      needsOwnerReasons: needsOwnerReasons({ ownerOnly, owner, openTasks: open, items, delayedCount }),
      overdueCount, delayedCount, typicalDraftSeconds: typical,
      timing: current?.timing ?? null, timingDetail: current?.timingDetail ?? null
    };
  });
}

export interface OfficeOverview {
  needsOwner: { agent: Agent; name: string; reason: string }[];
  overdueReviews: { agent: Agent; name: string; count: number }[];
  delayedDrafts: { agent: Agent; name: string; count: number }[];
  overloaded: { agent: Agent; name: string; count: number }[];
  idle: { agent: Agent; name: string }[];
  openTasks: number;
}

export function officeOverview(desks: OfficeDeskView[]): OfficeOverview {
  return {
    needsOwner: desks.filter((desk) => desk.needsOwnerReasons.length > 0)
      .map((desk) => ({ agent: desk.agent, name: desk.name, reason: desk.needsOwnerReasons.join(' · ') })),
    overdueReviews: desks.filter((desk) => desk.overdueCount > 0)
      .map((desk) => ({ agent: desk.agent, name: desk.name, count: desk.overdueCount })),
    delayedDrafts: desks.filter((desk) => desk.delayedCount > 0)
      .map((desk) => ({ agent: desk.agent, name: desk.name, count: desk.delayedCount })),
    overloaded: desks.filter((desk) => desk.overloaded)
      .map((desk) => ({ agent: desk.agent, name: desk.name, count: desk.openTasks })),
    idle: desks.filter((desk) => desk.idle).map((desk) => ({ agent: desk.agent, name: desk.name })),
    openTasks: desks.reduce((sum, desk) => sum + desk.openTasks, 0)
  };
}

export interface OfficeTaskDraft {
  title: string;
  detail: string;
  lane: string;
  due: string;
}

export type OfficeTaskValidation =
  | { ok: true; value: { title: string; detail: string; lane: Lane; agent: Agent; due_at: string | null } }
  | { ok: false; error: string; values: OfficeTaskDraft };

/** Validate a new task from an Office desk before it reaches the database. */
export function validateOfficeTask(agentInput: string, input: OfficeTaskDraft, owner: boolean): OfficeTaskValidation {
  const values: OfficeTaskDraft = {
    title: input.title ?? '', detail: input.detail ?? '', lane: input.lane ?? '', due: input.due ?? ''
  };
  const agent = agentInput.trim().toLowerCase();
  const title = values.title.trim();
  const detail = values.detail.trim();
  const due = values.due.trim();
  if (!Object.hasOwn(team, agent)) return { ok: false, error: 'Choose a valid studio role.', values };
  if (agent === 'oscar' && !owner) return { ok: false, error: 'Only the owner can add finance work.', values };
  if (!title || title.length > 160) return { ok: false, error: 'Add a short title of up to 160 characters.', values };
  if (!detail || detail.length > 8000) return { ok: false, error: 'Add the brief. It must be 1 to 8,000 characters.', values };
  if (!lanes.includes(values.lane as Lane)) return { ok: false, error: 'Choose a service lane.', values };
  const deadline = due ? studioDate(due) : null;
  if (due && !deadline) return { ok: false, error: 'Use a valid review date.', values };
  return { ok: true, value: { title, detail, lane: values.lane as Lane, agent: agent as Agent, due_at: deadline } };
}
