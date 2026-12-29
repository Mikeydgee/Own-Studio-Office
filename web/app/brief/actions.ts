'use server';

import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { briefPayload, loadWeeklyBrief } from '../../lib/brief';
import { getFollowupRepository } from '../../lib/followup-data';
import { isFollowupId } from '../../lib/followups';
import { londonToday } from '../../lib/growth';
import { ownerNotificationConfigured } from '../../lib/owner-notifications';
import { containsEmail } from '../../lib/questions';
import { isEmail } from '../../lib/studio';
import { systemClient } from '../../lib/supabase';

const briefUrl = (notice: string, open?: string) =>
  `/brief?notice=${notice}${open ? `&open=${encodeURIComponent(open)}` : ''}`;

const uuidOf = (value: FormDataEntryValue | null): string | null =>
  typeof value === 'string' && /^[\da-f-]{36}$/i.test(value) ? value : null;

/** Queue the brief through the existing owner email path. No direct send. */
export async function emailBrief(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  if (!ownerNotificationConfigured()) redirect('/brief?notice=email-off');
  if (form.get('confirmed') !== 'yes') redirect(briefUrl('email-confirm', 'email'));

  const brief = await loadWeeklyBrief(db, londonToday());
  if (brief.unavailable) redirect(briefUrl('email-incomplete', 'email'));
  const { error } = await systemClient().from('studio_notifications').insert({
    event_key: `brief:${brief.window.from}:manual:${randomUUID()}`,
    kind: 'weekly_brief',
    payload: briefPayload(brief)
  });
  revalidatePath('/brief');
  redirect(`/brief?notice=${error ? 'email-failed' : 'email-queued'}`);
}

/**
 * Approve one waiting question from the brief. The public answer and the
 * optional customer email use the same words and go through the existing
 * question function, which is owner-only and queues mail through the approved
 * outbox. Nothing is sent directly from this page.
 */
export async function replyQuestion(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const id = uuidOf(form.get('question'));
  if (!id) redirect('/brief?notice=failed');
  const answer = String(form.get('answer') ?? '').trim();
  const publicQuestion = String(form.get('public_question') ?? '').trim();
  const send = form.get('send') === 'yes';
  const subject = String(form.get('subject') ?? '').trim();
  if (!answer || answer.length > 4000 || !publicQuestion || publicQuestion.length > 1000
    || containsEmail(publicQuestion)
    || (send && (!subject || subject.length > 160 || /[\u0000-\u001f\u007f]/.test(subject)))) {
    redirect(briefUrl('question-invalid', `question:${id}`));
  }
  if (form.get('confirmed') !== 'yes') redirect(briefUrl('question-confirm', `question:${id}`));

  const { data, error } = await db.rpc('studio_answer_question_reply', {
    q: id, q_answer: answer, q_public_question: publicQuestion,
    q_subject: send ? subject : '', q_send: send
  });
  const result = typeof data === 'string' ? data : null;
  revalidatePath('/brief');
  if (!error && result === 'queued') redirect('/brief?notice=question-emailed');
  if (!error && result === 'no_email') redirect('/brief?notice=question-no-email');
  if (!error && result === 'published') redirect('/brief?notice=question-published');
  redirect(briefUrl('failed', `question:${id}`));
}

/**
 * Queue one approved follow-up message from the brief. The existing follow-up
 * queue validates the owner, writes the approved outbox row and moves the
 * customer to Recently contacted. Nothing sends until the worker runs.
 */
export async function queueFollowupMessage(form: FormData) {
  const { owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const raw = form.get('followup');
  const id = typeof raw === 'string' && isFollowupId(raw) ? raw : null;
  if (!id) redirect('/brief?notice=failed');
  const recipient = String(form.get('recipient') ?? '').trim().toLowerCase();
  const subject = String(form.get('subject') ?? '').trim();
  const body = String(form.get('body') ?? '').trim();
  if (!isEmail(recipient) || !subject || subject.length > 160
    || /[\u0000-\u001f\u007f]/.test(subject) || !body || body.length > 10000) {
    redirect(briefUrl('followup-invalid', `followup:${id}`));
  }
  if (form.get('confirmed') !== 'yes') redirect(briefUrl('followup-confirm', `followup:${id}`));

  const repo = await getFollowupRepository();
  const queued = await repo.queueMessage(id, recipient, subject, body);
  revalidatePath('/brief');
  redirect(queued ? '/brief?notice=followup-queued' : briefUrl('failed', `followup:${id}`));
}
