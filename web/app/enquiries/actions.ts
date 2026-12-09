'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { getEnquiry } from '../../lib/enquiries';
import { enquiryStatuses } from '../../lib/enquiry-pipeline';
import { isEnquiryId } from '../../lib/studio';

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
