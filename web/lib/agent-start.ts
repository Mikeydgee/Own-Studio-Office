export interface TaskStart {
  /** The task row the claim actually returned, or null when nothing was claimed. */
  claimed: string | null;
  /** The task this run queued for another agent, when it made one. */
  handoff: string | null;
}

export type TaskStarter = (taskId?: string) => Promise<TaskStart>;

/**
 * Starts one named task. It never asks the worker for "the oldest queued task",
 * so older work waits for the cron. When the run queues a handoff, only that
 * handoff task starts next. A second trigger for the same task finds the claim
 * already taken and does nothing, so one task never starts twice.
 */
export async function startNamedTask(run: TaskStarter, taskId: string): Promise<TaskStart[]> {
  const first = await run(taskId);
  if (!first.claimed || !first.handoff) return [first];
  return [first, await run(first.handoff)];
}
