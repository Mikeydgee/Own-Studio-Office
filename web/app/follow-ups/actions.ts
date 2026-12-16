'use server';

import { redirect } from 'next/navigation';
import { generateText } from '../../lib/model';
import { modelConfigured } from '../../lib/config';
import { suggestedBody, writingContext, writingInstructions } from '../../lib/followup-writing';
import { demoFollowupsEnabled, getFollowupRepository } from '../../lib/followup-data';
import { followupDraft, isFollowupId, isFollowupSnoozeDays } from '../../lib/followups';
import { isEmail } from '../../lib/studio';

const idOf = (form: FormData) => {
  const value = form.get('followup');
  return typeof value === 'string' && isFollowupId(value) ? value : null;
};

const back = (path: string, notice: string, anchor = 'due') =>
  `${path}${path.includes('?') ? '&' : '?'}notice=${notice}#${anchor}`;

export async function markContacted(form: FormData) {
  const repo = await getFollowupRepository();
  const id = idOf(form);
  if (!id) redirect(back(repo.path, 'invalid'));
  redirect(back(repo.path, await repo.contact(id) ? 'contacted' : 'failed', 'contacted'));
}

export async function queueFollowupMessage(form: FormData) {
  const repo = await getFollowupRepository();
  const id = idOf(form);
  const recipient = String(form.get('recipient') ?? '').trim().toLowerCase();
  const subject = String(form.get('subject') ?? '').trim();
  const body = String(form.get('body') ?? '').trim();
  if (!id || !isEmail(recipient) || !subject || subject.length > 160
    || /[\u0000-\u001f\u007f]/.test(subject) || !body || body.length > 10000
    || form.get('confirmed') !== 'yes') {
    redirect(back(repo.path, 'invalid'));
  }
  const queued = await repo.queueMessage(id, recipient, subject, body);
  redirect(back(repo.path, queued ? 'message-queued' : 'message-failed', 'contacted'));
}

export async function snoozeFollowup(form: FormData) {
  const repo = await getFollowupRepository();
  const id = idOf(form);
  const days = Number(form.get('days'));
  if (!id || !isFollowupSnoozeDays(days)) redirect(back(repo.path, 'invalid'));
  redirect(back(repo.path, await repo.snooze(id, days) ? 'snoozed' : 'failed'));
}

export async function closeFollowup(form: FormData) {
  const repo = await getFollowupRepository();
  const id = idOf(form);
  if (!id) redirect(back(repo.path, 'invalid'));
  redirect(back(repo.path, await repo.close(id) ? 'closed' : 'failed'));
}

export async function suggestFollowup(id: string) {
  if (typeof id !== 'string' || !isFollowupId(id) || demoFollowupsEnabled()) return null;
  const repo = await getFollowupRepository();
  if (!modelConfigured()) return null;
  try {
    const board = await repo.load();
    const row = board.rows.find(item => item.id === id);
    if (board.unavailable || !row || !['open', 'snoozed'].includes(row.status)) return null;
    const text = await generateText(row.id, writingInstructions, writingContext(row), 300, false);
    return suggestedBody(followupDraft(row).body, text);
  } catch {
    return null;
  }
}
