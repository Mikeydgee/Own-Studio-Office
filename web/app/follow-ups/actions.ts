'use server';

import { redirect } from 'next/navigation';
import { getFollowupRepository } from '../../lib/followup-data';
import { isFollowupId, isFollowupSnoozeDays } from '../../lib/followups';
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
  redirect(back(repo.path, queued ? 'message-queued' : 'message-failed', 'exceptions'));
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
