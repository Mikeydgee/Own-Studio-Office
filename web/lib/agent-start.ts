import { handoffMaxHops } from './handoffs.ts';

export interface TaskStart {
  /** The task row the claim actually returned, or null when nothing was claimed. */
  claimed: string | null;
  /** The task this run queued for another agent, when it made one. */
  handoff: string | null;
  /** A real claim was postponed without consuming an attempt. */
  deferred?: 'monthly_budget';
}

export type TaskStarter = (taskId?: string) => Promise<TaskStart>;

/**
 * Starts one named task. It never asks the worker for "the oldest queued task",
 * so older work waits for the cron. When a run queues a handoff, that handoff
 * task starts next, and the chain keeps going until a step hands nothing on or
 * the hop limit is reached. A second trigger for the same task finds the claim
 * already taken and does nothing, so one task never starts twice.
 */
export async function startNamedTask(run: TaskStarter, taskId: string): Promise<TaskStart[]> {
  const results: TaskStart[] = [];
  let next: string | null = taskId;
  for (let hop = 0; next && hop <= handoffMaxHops; hop++) {
    const result = await run(next);
    results.push(result);
    next = result.claimed && result.handoff ? result.handoff : null;
  }
  return results;
}
