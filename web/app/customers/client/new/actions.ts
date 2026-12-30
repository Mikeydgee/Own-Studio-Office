'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireMember } from '../../../../lib/access';
import { parseClientContact } from '../../../../lib/client-contact';
import { isEmail, isEnquiryId } from '../../../../lib/studio';

export async function createSavedClient(_previous: { error: string }, form: FormData): Promise<{ error: string }> {
  const { db, owner } = await requireMember();
  if (!owner) return { error: 'Only the studio owner can add a client.' };

  const rawEmail = form.get('email');
  const request = form.get('request');
  if (typeof rawEmail !== 'string' || typeof request !== 'string' || !isEnquiryId(request)) {
    return { error: 'This form could not be checked. Refresh and try again.' };
  }
  const email = rawEmail.trim().toLowerCase();
  if (email && (email.length > 254 || !isEmail(email) || /[\s<>]/.test(email))) {
    return { error: 'Enter a valid email address or leave it blank.' };
  }
  const profile = parseClientContact(form);
  if (!profile.ok) return { error: profile.error };
  if (profile.fields.p_contact_preference === 'email' && !email) {
    return { error: 'Add an email address or choose another contact preference.' };
  }
  const result = await db.rpc('studio_create_client_contact', {
    p_request: request, p_email: email || null, ...profile.fields
  }).maybeSingle();
  const row = result.data as { status?: unknown; client_id?: unknown } | null;
  if (result.error || !row) return { error: 'Couldn’t save this client. Sign in again or try again shortly.' };
  if (row.status === 'duplicate_email') return { error: 'A saved client already uses that email. Find their record in Clients instead.' };
  if (row.status === 'conflict') return { error: 'This form has already been used. Open a new Add client form to continue.' };
  if (row.status === 'invalid') return { error: 'Check the contact details and try again.' };
  if (!['created','existing'].includes(String(row.status)) || row.client_id !== request) {
    return { error: 'Couldn’t verify that the client was saved. Check Clients before retrying.' };
  }
  revalidatePath('/customers');
  redirect(`/customers/client/${request}`);
}
