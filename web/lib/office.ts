import { londonTime } from './studio-time.ts';
import type { Agent, Task } from './studio.ts';

export type OfficeTask = Pick<Task, 'id' | 'title' | 'lane' | 'due_at'> & {
  status: Exclude<Task['status'], 'done'>;
  claimed_at: string | null;
};

export interface OfficeWork {
  agent: Agent;
  open_tasks: number;
  task: OfficeTask;
  typical_draft_seconds: number | null;
}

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
