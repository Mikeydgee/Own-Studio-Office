'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { outboundProblem } from '../../lib/config';
import { getFollowupRepository } from '../../lib/followup-data';
import { isFollowupId, isFollowupSnoozeDays } from '../../lib/followups';
import { isEmail } from '../../lib/studio';

export interface FollowupMessageState {
  error?: string;
  values?: { recipient: string; subject: string; body: string };
}

const sectionAnchors = ['due', 'upcoming', 'contacted', 'snoozed', 'closed'] as const;
type SectionAnchor = typeof sectionAnchors[number];

const anchorOf = (form: FormData, fallback: SectionAnchor): SectionAnchor => {
  const value = form.get('anchor');
  return typeof value === 'string' && (sectionAnchors as readonly string[]).includes(value)
    ? value as SectionAnchor : fallback;
};

const idOf = (form: FormData) => {
  const value = form.get('followup');
  return typeof value === 'string' && isFollowupId(value) ? value : null;
};

const back = (path: string, notice: string, anchor: SectionAnchor = 'due') => {
  const joiner = path.includes('?') ? '&' : '?';
  return `${path}${joiner}notice=${notice}#${anchor}`;
};

/** Keep the page, Today's counts and the preview in step after a change. */
function refresh(repoPath: string) {
  revalidatePath('/follow-ups');
  revalidatePath('/');
  if (repoPath.startsWith('/preview')) revalidatePath('/preview');
}

export async function markContacted(form: FormData) {
  const repo = await getFollowupRepository();
  const id = idOf(form);
  const anchor = anchorOf(form, 'due');
  if (!id) redirect(back(repo.path, 'invalid', anchor));
  const changed = await repo.contact(id);
  if (changed) refresh(repo.path);
  redirect(back(repo.path, changed ? 'contacted' : 'failed', changed ? 'contacted' : anchor));
}

export async function queueFollowupMessage(
  _previous: FollowupMessageState | undefined, form: FormData
): Promise<FollowupMessageState> {
  const repo = await getFollowupRepository();
  const id = idOf(form);
  const recipient = String(form.get('recipient') ?? '').trim().toLowerCase();
  const subject = String(form.get('subject') ?? '').trim();
  const body = String(form.get('body') ?? '').trim();
  const values = { recipient, subject, body };
  if (!id || !isEmail(recipient) || !subject || subject.length > 160
    || /[\u0000-\u001f\u007f]/.test(subject) || !body || body.length > 10000) {
    return {
      error: 'Check the email address, subject and message. The subject can be up to 160 characters and the message up to 10,000.',
      values
    };
  }
  if (form.get('confirmed') !== 'yes') {
    return { error: 'Tick the approval box to confirm you have read this exact message and recipient.', values };
  }
  const issue = outboundProblem();
  if (!repo.path.startsWith('/preview') && issue) {
    return {
      error: `Email is not configured, so this message cannot be queued yet. ${issue} You can still mark the person as contacted and send the message from your own email.`,
      values
    };
  }
  const queued = await repo.queueMessage(id, recipient, subject, body);
  if (!queued) {
    return { error: 'That message could not be queued. Check the email address and try again.', values };
  }
  refresh(repo.path);
  redirect(back(repo.path, 'message-queued', 'contacted'));
}

export async function snoozeFollowup(form: FormData) {
  const repo = await getFollowupRepository();
  const id = idOf(form);
  const days = Number(form.get('days'));
  const anchor = anchorOf(form, 'due');
  if (!id || !isFollowupSnoozeDays(days)) redirect(back(repo.path, 'invalid', anchor));
  const changed = await repo.snooze(id, days);
  if (changed) refresh(repo.path);
  redirect(back(repo.path, changed ? 'snoozed' : 'failed', changed ? 'snoozed' : anchor));
}

export async function closeFollowup(form: FormData) {
  const repo = await getFollowupRepository();
  const id = idOf(form);
  const anchor = anchorOf(form, 'due');
  if (!id) redirect(back(repo.path, 'invalid', anchor));
  const changed = await repo.close(id);
  if (changed) refresh(repo.path);
  redirect(back(repo.path, changed ? 'closed' : 'failed', changed ? 'closed' : anchor));
}
