'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { isEmail, isEnquiryId } from '../../lib/studio';
import { readClientDirectory, type DirectoryPage } from './directory-data';

const clean = (value: FormDataEntryValue | null) => String(value ?? '').trim();

export async function replyToCustomer(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');

  const recipient = clean(form.get('email')).toLowerCase();
  const name = clean(form.get('name')).slice(0, 120);
  const subject = clean(form.get('subject'));
  const body = clean(form.get('body'));
  const parent = clean(form.get('parent'));
  const references = clean(form.get('references'));
  const params = new URLSearchParams({ ...(name ? { name } : {}), email: recipient });
  const back = `/customers?${params.toString()}`;

  if (!isEmail(recipient)) redirect(`${back}&notice=reply-address`);
  if (form.get('confirmed') !== 'yes') redirect(`${back}&notice=reply-confirm`);
  if (subject.length < 1 || subject.length > 160 || /[\u0000-\u001f]/.test(subject)
    || body.length < 1 || body.length > 8000) redirect(`${back}&notice=reply-invalid`);

  const { data, error } = await db.rpc('studio_queue_customer_reply', {
    recipient,
    subject,
    body,
    parent_message: parent || null,
    parent_references: references || null
  });
  if (error || !data) redirect(`${back}&notice=reply-failed`);

  redirect(`/customers?${params.toString()}&notice=reply-queued`);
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
