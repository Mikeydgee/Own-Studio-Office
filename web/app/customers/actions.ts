'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { isEmail } from '../../lib/studio';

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
