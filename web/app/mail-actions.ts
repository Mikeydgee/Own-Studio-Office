'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../lib/access';
import { sendApprovedMail } from '../lib/approved-mail';
import { outboundProblem } from '../lib/config';
import { isEmail, isEnquiryId } from '../lib/studio';

function followUp(form: FormData, code: string): never {
  const view = form.get('view');
  const enquiry = form.get('enquiry');
  const task = form.get('task');
  if (view === 'quote' && isEnquiryId(enquiry)) {
    redirect(`/enquiries?enquiry=${enquiry}&mail=${code}#quote-documents`);
  }
  if (view === 'task' && isEnquiryId(task)) {
    redirect(`/?task=${task}&mail=${code}#review`);
  }
  redirect(`/integrations?mail=${code}`);
}

// Removing a suppression allows a fixed address to receive studio email again.
export async function clearMailSuppression(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const address = String(form.get('address') ?? '').trim().toLowerCase();
  if (!isEmail(address)) redirect('/integrations?mail=suppression-invalid');
  const { error } = await db.from('studio_email_suppressions').delete().eq('address', address);
  redirect(`/integrations?mail=${error ? 'suppression-failed' : 'suppression-cleared'}`);
}

// The retry claim and the provider send use one row. A sent row has a provider
// id, so the database refuses to claim it again.
export async function retryMail(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const id = form.get('mail');
  if (!isEnquiryId(id)) followUp(form, 'retry-unavailable');
  if (outboundProblem()) followUp(form, 'retry-setup');

  const { data, error } = await db.rpc('studio_retry_mail', { mail: id });
  const claimed = data?.[0];
  if (error || !claimed) {
    // A second click loses the atomic claim. Say plainly when the row is
    // already sent, so the owner does not think the retry failed.
    const { data: existing } = await db.from('studio_outbox').select('status').eq('id', id).maybeSingle();
    followUp(form, existing?.status === 'sent' ? 'retry-already-sent' : 'retry-unavailable');
  }

  let sent = false;
  try {
    sent = await sendApprovedMail({ mail: claimed });
  } catch {
    sent = false;
  }
  const { data: row } = await db.from('studio_outbox').select('status').eq('id', id).maybeSingle();
  followUp(form, sent || row?.status === 'sent' ? 'retry-sent' : row?.status === 'attention' ? 'retry-refused' : 'retry-pending');
}
