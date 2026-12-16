import type { SupabaseClient } from '@supabase/supabase-js';
import { heldClientMail } from './promise-inbox.ts';
import type { WaitingCounts } from './waiting.ts';

type WorkCount = { count: number; taskId: string | null } | null;
export interface DeskWorkChecks {
  failed: WorkCount;
  blocked: WorkCount;
  delivery: number | null;
}

function exactCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

async function readWorkCount(
  read: () => PromiseLike<{ data: unknown; count: number | null; error: unknown }>,
  key: 'id' | 'task_id',
): Promise<WorkCount> {
  try {
    const { data, count, error } = await read();
    if (error || count === null || exactCount(count) === null) return null;
    const id: unknown = count === 1 && Array.isArray(data) ? data[0]?.[key] : null;
    return {
      count,
      taskId: typeof id === 'string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id) ? id : null,
    };
  } catch { return null; }
}

/** Use the member's own role-filtered DB. The one-row limit only limits the
 * exact task link; the authoritative count covers every matching record. */
export async function readDeskWorkChecks(db: SupabaseClient): Promise<DeskWorkChecks> {
  const [failed, blocked, delivery] = await Promise.all([
    readWorkCount(() => db.from('studio_tasks').select('id', { count: 'exact' }).eq('status', 'failed').limit(1), 'id'),
    readWorkCount(() => db.from('studio_task_questions').select('task_id', { count: 'exact' })
      .eq('status', 'waiting').limit(1), 'task_id'),
    heldClientMail(db).then(exactCount).catch(() => null),
  ]);
  return { failed, blocked, delivery };
}

type DeskCheck = { label: string; count: number | null; href: string };

export function describeDeskNeeds(waiting: WaitingCounts | null, work: DeskWorkChecks | undefined, sample = false) {
  const decisions: DeskCheck[] = [
    { label: 'Work to review', count: waiting?.reviewTasks ?? null, href: sample ? '/preview?filter=review#work-queue' : '/?filter=review#work-queue' },
    ...(!sample ? [
      { label: 'Documents to approve', count: waiting?.documents ?? null, href: '/knowledge' },
      { label: 'Templates to approve', count: waiting?.templates ?? null, href: '/templates' },
    ] : []),
  ];
  const followThrough: DeskCheck[] = [
    ...(!sample ? [
      { label: 'Failed tasks', count: work?.failed?.count ?? null,
        href: work?.failed?.count === 1 && work.failed.taskId ? `/?task=${work.failed.taskId}#review` : '/?filter=review#work-queue' },
      { label: 'Tasks waiting for information', count: work?.blocked?.count ?? null,
        href: work?.blocked?.count === 1 && work.blocked.taskId ? `/?task=${work.blocked.taskId}#task-question` : '/handoffs#handoff-map-title' },
    ] : []),
    { label: 'Customer questions', count: waiting?.questions ?? null, href: sample ? '/preview?view=questions' : '/questions#waiting' },
    { label: 'Follow-ups due', count: waiting?.followups ?? null, href: sample ? '/preview?view=follow-ups' : '/follow-ups#due' },
    ...(!sample ? [{ label: 'Delivery checks', count: work?.delivery ?? null, href: '/follow-ups#exceptions' }] : []),
  ];
  const all = [...decisions, ...followThrough];
  const incomplete = all.some(({ count }) => count === null);
  const summary = all.some(({ count }) => count !== null && count > 0) ? 'Needs attention'
    : incomplete ? 'Unavailable' : 'Clear';
  return { decisions, work: followThrough, summary, incomplete };
}
