import type { HandoffRequest } from './handoffs.ts';

export interface HandoffRpcResponse {
  data: unknown;
  error: unknown;
}

export interface HandoffRpcClient {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<HandoffRpcResponse>;
}

export interface QueueHandoffDependencies {
  rpc: HandoffRpcClient['rpc'];
  /** Find an open handoff task for this source, if one already exists. */
  openTask: (sourceTask: string) => PromiseLike<string | null>;
  attempts?: number;
}

export interface QueueHandoffResult {
  taskId: string | null;
  error: unknown | null;
  attempts: number;
}

export const HANDOFF_FAILURE_WARNING =
  'The handoff to the next desk was not created. Send the handoff again from this task, or ask the owner to retry.';

/**
 * BQ-23: queue the worker handoff with a bounded retry. A lost response after
 * the database committed is not a failure when an open handoff already exists,
 * and a retry cannot create a second open handoff for the same source task.
 */
export async function queueWorkerHandoff(
  deps: QueueHandoffDependencies,
  input: { source: string; claim: string; handoff: HandoffRequest }
): Promise<QueueHandoffResult> {
  const limit = Math.max(1, Math.trunc(deps.attempts ?? 2));
  let lastError: unknown = new Error('The handoff was not created');
  let used = 0;
  for (let attempt = 1; attempt <= limit; attempt += 1) {
    used = attempt;
    try {
      const { data, error } = await deps.rpc('studio_worker_handoff', {
        source: input.source,
        claim: input.claim,
        recipient: input.handoff.to,
        subject: input.handoff.subject,
        message: input.handoff.message,
        payload: input.handoff.data,
        reason: input.handoff.reason
      });
      if (!error) {
        if (typeof data === 'string' && data) return { taskId: data, error: null, attempts: used };
        let existing: string | null = null;
        try {
          existing = await deps.openTask(input.source);
        } catch {
          existing = null;
        }
        if (existing) return { taskId: existing, error: null, attempts: used };
        return { taskId: null, error: new Error('The handoff was not created'), attempts: used };
      }
      lastError = error;
    } catch (error) {
      lastError = error;
    }
  }
  // The RPC may have committed while every reply was lost. Check for an open
  // handoff task before reporting a failure, so a retry cannot look failed
  // when the handoff already exists.
  try {
    const existing = await deps.openTask(input.source);
    if (existing) return { taskId: existing, error: null, attempts: used };
  } catch {
    // Keep the original failure.
  }
  return { taskId: null, error: lastError, attempts: used };
}

/** Add the handoff warning to the draft blockers, keeping the newest items bounded. */
export function handoffWarningSections<T extends { missing: string[] }>(
  sections: T | null,
  warning = HANDOFF_FAILURE_WARNING
): T | null {
  if (!sections) return null;
  const missing = [...new Set([...sections.missing.filter((item) => item !== warning), warning])].slice(0, 8);
  return { ...sections, missing };
}
