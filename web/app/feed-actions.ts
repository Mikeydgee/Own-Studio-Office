'use server';

import { revalidatePath } from 'next/cache';
import { requireMember } from '../lib/access';
import { startAgentWorkNow } from '../lib/agent-wake';
import { saveTask, taskDraft } from '../lib/task-create';
import { systemClient } from '../lib/supabase';

export type FeedActionResult = { ok: true; message: string } | { ok: false; error: string };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const feedItem = /^(handoff|question|mail|event):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Keep one dismissed row per feed item. A second press changes nothing. */
async function hide(itemId: string, uid: string) {
  const { error } = await systemClient().from('studio_feed_dismissals')
    .upsert({ item_id: itemId, dismissed_by: uid }, { onConflict: 'item_id' });
  return !error;
}

export async function dismissFeedItem(itemId: string): Promise<FeedActionResult> {
  const { owner, uid } = await requireMember();
  if (!owner) return { ok: false, error: 'Only the owner can change the feed.' };
  if (!feedItem.test(itemId)) return { ok: false, error: 'That feed item could not be found.' };
  if (!(await hide(itemId, uid))) return { ok: false, error: 'The item could not be dismissed. Try again.' };
  revalidatePath('/');
  return { ok: true, message: 'Dismissed.' };
}

export async function completeFeedTask(taskId: string): Promise<FeedActionResult> {
  const { db, owner } = await requireMember();
  if (!owner) return { ok: false, error: 'Only the owner can complete a step.' };
  if (!uuid.test(taskId)) return { ok: false, error: 'That task could not be found.' };
  const { data, error } = await db.rpc('studio_review_task', { task: taskId, transition: 'close' });
  if (error || !data) {
    return { ok: false, error: 'The step could not be completed. It may still wait on an email or an answer.' };
  }
  revalidatePath('/');
  return { ok: true, message: 'Step completed.' };
}

/**
 * An issue becomes a task for Robin Banks. The task is internal, so his answer
 * arrives in the chat instead of becoming an email draft.
 */
export async function reportFeedIssue(input: {
  itemId: string; title: string; state: string; text: string; issue: string;
}): Promise<FeedActionResult> {
  const { db, owner, uid } = await requireMember();
  if (!owner) return { ok: false, error: 'Only the owner can report an issue.' };
  if (!feedItem.test(input.itemId)) return { ok: false, error: 'That feed item could not be found.' };
  const issue = input.issue.trim();
  if (issue.length < 8) return { ok: false, error: 'Describe the issue in a few words.' };
  if (issue.length > 2000) return { ok: false, error: 'Keep the issue under 2,000 characters.' };
  const title = `Issue: ${input.title}`.slice(0, 160);
  const detail = [
    'Issue reported from the live agent feed.',
    `Step: ${input.title}`,
    `State: ${input.state}`,
    input.text ? `Latest: ${input.text}` : '',
    '',
    'What is wrong:',
    issue
  ].filter(Boolean).join('\n').slice(0, 8000);
  const draft = taskDraft({ title, detail, lane: 'Studio', agent: 'michael', source_ref: 'feed' });
  if (!draft) return { ok: false, error: 'The issue could not be sent. Try again.' };
  const { id, error } = await saveTask(db, draft);
  if (error || !id) return { ok: false, error: 'The issue could not be sent. Try again.' };
  startAgentWorkNow(id);
  // The new task is the record now. Hide the old row so it does not repeat.
  await hide(input.itemId, uid);
  revalidatePath('/');
  return { ok: true, message: 'Sent to Robin Banks. He will decide the next step.' };
}
