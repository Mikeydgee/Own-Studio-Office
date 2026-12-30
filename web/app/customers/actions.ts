'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { customerReplyProblem } from '../../lib/customer';
import {
  categoriseQuestion, isQuestionCategory, isQuestionSource
} from '../../lib/questions';
import { isEmail, isEnquiryId } from '../../lib/studio';
import { readClientDirectory, type DirectoryPage } from './directory-data';

const clean = (value: FormDataEntryValue | null) => String(value ?? '').trim();

export interface ReplyState {
  error?: string;
  field?: 'recipient' | 'subject' | 'body' | 'confirm';
  values?: { recipient: string; subject: string; body: string; parent: string; references: string };
}

/**
 * Queue one owner-approved reply. The exact recipient, subject and body are
 * checked again on the server. Nothing sends directly: the reply becomes one
 * review task and one approved outbox row whose parent is the client's Message-ID.
 */
export async function replyToCustomer(previous: ReplyState | undefined, form: FormData): Promise<ReplyState> {
  const { db, owner } = await requireMember();
  const recipient = clean(form.get('email')).toLowerCase();
  const name = clean(form.get('name')).slice(0, 120);
  const subject = clean(form.get('subject'));
  const body = String(form.get('body') ?? '').trim();
  const parent = clean(form.get('parent'));
  const references = clean(form.get('references'));
  const values = { recipient, subject, body, parent, references };
  if (!owner) return { error: 'Only the studio owner can queue a client reply.', values };

  const problem = customerReplyProblem({ recipient, subject, body, confirmed: form.get('confirmed') === 'yes' });
  if (problem) return { error: problem.message, field: problem.field, values };

  const { data, error } = await db.rpc('studio_queue_customer_reply', {
    recipient,
    subject,
    body,
    parent_message: parent || null,
    parent_references: references || null
  });
  if (error || !data) {
    return { error: 'The reply could not be queued. Check the approved email queue and try again.', values };
  }

  // Link the notice to the review task in Today when the queue row has one.
  let taskId = '';
  try {
    const { data: row } = await db.from('studio_outbox').select('task_id').eq('id', data).maybeSingle();
    if (row && typeof (row as { task_id?: unknown }).task_id === 'string') taskId = (row as { task_id: string }).task_id;
  } catch {
    // The reply is already queued. The notice still shows without the task link.
  }

  revalidatePath('/customers');
  revalidatePath('/');
  const params = new URLSearchParams({ ...(name ? { name } : {}), email: recipient, notice: 'reply-queued' });
  if (taskId) params.set('task', taskId);
  redirect(`/customers?${params.toString()}#email-thread`);
}

export interface CustomerQuestionState {
  ok?: boolean;
  error?: string;
  field?: 'question' | 'email' | 'source';
}

/** Add a question from the customer record without leaving the page. Owner only. */
export async function addCustomerQuestion(
  _previous: CustomerQuestionState | undefined, form: FormData
): Promise<CustomerQuestionState> {
  const { db, owner } = await requireMember();
  if (!owner) return { error: 'Only the studio owner can add a customer question.' };
  const question = clean(form.get('question'));
  const name = clean(form.get('name')).slice(0, 120);
  const email = clean(form.get('email')).toLowerCase();
  const source = clean(form.get('source')) || 'other';

  if (!question || question.length > 1000) {
    return { error: 'Add the question. Keep it under 1,000 characters.', field: 'question' };
  }
  if (email && (email.length > 254 || !isEmail(email))) {
    return { error: 'Enter a valid email address, or leave it blank.', field: 'email' };
  }
  if (!isQuestionSource(source)) return { error: 'Choose where the question came from.', field: 'source' };

  const category = categoriseQuestion(question);
  const { data, error } = await db.rpc('studio_create_question', {
    q_text: question, q_name: name || null, q_email: email || null,
    q_source: source, q_category: isQuestionCategory(category) ? category : 'general'
  });
  if (error || !data) return { error: 'The question could not be added. Refresh and try again.' };

  for (const path of ['/questions', '/answers', '/customers', '/brief', '/']) revalidatePath(path);
  return { ok: true };
}

// POST keeps directory search terms out of URLs and leaves the old exact lookup unchanged.
export async function browseClients(previous: DirectoryPage, form: FormData): Promise<DirectoryPage> {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');

  const mode = form.get('mode');
  if (mode === 'next' || mode === 'previous') {
    const term = typeof previous?.term === 'string' ? previous.term.trim().slice(0, 120) : '';
    const order = previous?.order === 'az' ? 'az' : 'recent';
    const trail = Array.isArray(previous?.cursors) ? previous.cursors.slice(-100).filter(isEnquiryId) : [];
    if (mode === 'previous') return readClientDirectory(db, term, order, trail.slice(0, -1));
    const after = Array.isArray(previous?.entries) ? previous.entries.at(-1)?.project_id : null;
    if (isEnquiryId(after) && !trail.includes(after)) trail.push(after);
    return readClientDirectory(db, term, order, trail);
  }
  return readClientDirectory(db, clean(form.get('term')).slice(0, 120), form.get('order') === 'az' ? 'az' : 'recent');
}
