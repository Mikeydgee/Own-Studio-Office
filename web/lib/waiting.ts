import type { SupabaseClient } from '@supabase/supabase-js';

export interface WaitingCounts {
  reviewTasks: number;
  documents: number;
  templates: number;
  questions: number;
  followups: number;
}

export const emptyWaiting: WaitingCounts = {
  reviewTasks: 0, documents: 0, templates: 0, questions: 0, followups: 0
};

const count = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;

/** Reads the one waiting-count function. A missing key or a bad value reads as zero. */
export function parseWaitingCounts(value: unknown): WaitingCounts {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return emptyWaiting;
  const row = value as Record<string, unknown>;
  return {
    reviewTasks: count(row.review_tasks),
    documents: count(row.documents),
    templates: count(row.templates),
    questions: count(row.questions),
    followups: count(row.followups)
  };
}

export const waitingTotal = (counts: WaitingCounts) =>
  counts.reviewTasks + counts.documents + counts.templates + counts.questions + counts.followups;

/**
 * The only reader of the waiting-count function. Today, the weekly brief and
 * the nav badges all take their numbers from here, so the numbers cannot drift.
 */
export async function readWaitingCounts(
  db: Pick<SupabaseClient, 'rpc'>, { requireComplete = false } = {},
) {
  const { data, error } = await db.rpc('studio_waiting_counts');
  const incomplete = requireComplete && !['review_tasks', 'documents', 'templates', 'questions', 'followups'].every((key) => {
    const value: unknown = data?.[key];
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
  });
  return { counts: parseWaitingCounts(data), error: Boolean(error || incomplete) };
}
