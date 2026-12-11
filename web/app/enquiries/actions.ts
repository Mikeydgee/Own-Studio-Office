'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { getEnquiry } from '../../lib/enquiries';
import { enquiryStatuses } from '../../lib/enquiry-pipeline';
import { growthMoneyPence } from '../../lib/growth';
import { isEnquiryId, studioDate } from '../../lib/studio';

export async function updateEnquiry(form: FormData) {
  const { db, owner } = await requireMember();
  const enquiryId = form.get('enquiry');
  if (!owner || !isEnquiryId(enquiryId)) redirect('/enquiries');
  const destination = `/enquiries?enquiry=${enquiryId}`;
  const status = String(form.get('status') ?? '');
  const note = String(form.get('note') ?? '').trim();
  if (!Object.hasOwn(enquiryStatuses, status) || note.length > 2000 || !await getEnquiry(enquiryId).catch(() => null)) {
    redirect(`${destination}&notice=error#enquiry-detail`);
  }
  const { error } = await db.from('studio_enquiries').upsert({ enquiry_id: enquiryId, status, owner_note: note });
  redirect(`${destination}&notice=${error ? 'error' : 'saved'}#enquiry-detail`);
}

export async function recordEnquiryQuote(form: FormData) {
  const { db, owner } = await requireMember();
  const enquiryId = form.get('enquiry');
  if (!owner || !isEnquiryId(enquiryId)) redirect('/enquiries');
  const destination = `/enquiries?enquiry=${enquiryId}`;
  const pence = growthMoneyPence(String(form.get('amount') ?? '').trim());
  const sent = studioDate(String(form.get('sent_on') ?? '').trim());
  if (pence === undefined || pence === null || pence > 100_000_000 || !sent) {
    redirect(`${destination}&notice=quote-invalid#enquiry-detail`);
  }
  const { data, error } = await db.rpc('studio_record_enquiry_quote', {
    e: enquiryId, e_pence: pence, e_sent: sent.slice(0, 10)
  });
  redirect(`${destination}&notice=${error || !data ? 'quote-failed' : 'quote-saved'}#enquiry-detail`);
}

export async function skipEnquiryLead(form: FormData) {
  const { db, owner } = await requireMember();
  const enquiryId = form.get('enquiry');
  if (!owner || !isEnquiryId(enquiryId)) redirect('/enquiries');
  const from = form.get('from') === 'growth' ? 'growth' : 'enquiries';
  const { data, error } = await db.rpc('studio_skip_enquiry_lead', { e: enquiryId });
  const saved = !error && data === true;
  redirect(from === 'growth'
    ? `/growth?notice=${saved ? 'lead-skipped' : 'failed'}#pipeline`
    : `/enquiries?enquiry=${enquiryId}&notice=${saved ? 'lead-skipped' : 'lead-skip-failed'}#enquiry-detail`);
}
