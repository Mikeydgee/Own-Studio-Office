import type { TaskStart } from './agent-start.ts';
import type { WorkerError } from './worker-health.ts';

export interface WorkOutcome {
  count: number;
  failure?: WorkerError;
}

export type WorkStep = 'done' | 'idle' | 'deferred';
export class WorkerServiceUnavailable extends Error {}
export type DraftFailure = 'monthly_budget' | 'provider' | 'draft';

// A cap denial is not progress and is not a provider failure. Give other work
// a chance even when the oldest item cannot fit in the remaining monthly cap.
export const aiBudgetDelayMs = 30 * 60_000;
export function budgetRetryAt(now = Date.now()) {
  return new Date(now + aiBudgetDelayMs).toISOString();
}

export function draftRetryPatch(kind: DraftFailure, attempts: number, now = Date.now()) {
  const exhausted = kind === 'draft' && attempts >= 3;
  return {
    status: exhausted ? 'failed' : 'queued',
    claim_token: null,
    not_before: exhausted ? null : kind === 'monthly_budget' ? budgetRetryAt(now)
      : new Date(now + (kind === 'provider' ? 60 : 15) * 60_000).toISOString(),
    defer_reason: kind === 'monthly_budget' ? 'monthly_budget' : null,
    ...(kind !== 'draft' ? { attempts: Math.max(0, attempts - 1) } : {}),
    claimed_at: null
  };
}

export function draftStep(outcome: TaskStart): WorkStep {
  return !outcome.claimed ? 'idle' : outcome.deferred ? 'deferred' : 'done';
}

export async function drainWorker(work: () => Promise<boolean | WorkStep>, kind: WorkerError) {
  const outcome: WorkOutcome & { deferred: number } = { count: 0, deferred: 0 };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const result = await work();
      if (result === false || result === 'idle') break;
      if (result === 'deferred') outcome.deferred += 1;
      else outcome.count += 1;
    } catch (error) {
      outcome.failure = kind;
      if (error instanceof WorkerServiceUnavailable) break;
    }
  }
  return outcome;
}

export async function trackWork(work: () => Promise<boolean | number>, kind: WorkerError): Promise<WorkOutcome> {
  try {
    const count = Number(await work());
    if (!Number.isSafeInteger(count) || count < 0) throw new Error('Invalid worker count');
    return { count };
  } catch {
    return { count: 0, failure: kind };
  }
}

export function workerFailures(outcomes: WorkOutcome[]) {
  return [...new Set(outcomes.flatMap(({ failure }) => failure ? [failure] : []))];
}
