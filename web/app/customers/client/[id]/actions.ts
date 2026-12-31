'use server';

import { revalidatePath } from 'next/cache';
import { requireMember } from '../../../../lib/access';
import { parseClientContact } from '../../../../lib/client-contact';
import { clientEmailReview } from '../../../../lib/client-email-review';
import { robinClientEmailChangeFlag } from '../../../../lib/robin-client-email-change';
import { isEnquiryId } from '../../../../lib/studio';
import { sendChatMessage } from '../../../michael-chat/actions';

const denied = { ok: false, error: 'Sign in as the studio owner to change client details.' } as const;
const stale = { ok: false, error: 'This client changed elsewhere. Copy any edits, then refresh before trying again.' } as const;
const unavailable = { ok: false, error: 'The save could not be confirmed. Refresh to check before trying again.' } as const;

async function activeOwner() {
  const { db, owner } = await requireMember();
  if (!owner) return null;
  const session = await db.rpc('studio_auth_session_active');
  return !session.error && session.data === true ? db : null;
}

export async function saveClientContact(id: string, version: number, form: FormData) {
  const db = await activeOwner();
  if (!db) return denied;
  if (!isEnquiryId(id) || !Number.isSafeInteger(version) || version < 1) return stale;
  const input = parseClientContact(form);
  if (!input.ok) return input;
  const { data, error } = await db.rpc('studio_update_client_contact', {
    p_client: id, p_expected_version: version, ...input.fields
  }).maybeSingle<{ status: string; contact_version: number }>();
  if (error?.code === '42501') return denied;
  if (error || !data) return unavailable;
  if (data.status === 'missing' || data.status === 'stale') return stale;
  if (data.status === 'invalid') return { ok: false, error: 'Check the details and preferred contact method.' } as const;
  const changed = data.status === 'updated';
  if (changed ? data.contact_version !== version + 1
    : data.status !== 'unchanged' || data.contact_version !== version) return unavailable;

  revalidatePath('/customers');
  revalidatePath(`/customers/client/${id}`);
  return { ok: true, changed } as const;
}

export async function requestClientEmailReview(id: string, expectedEmail: string | null, next: string) {
  const db = await activeOwner();
  if (!db) return denied;
  if (!robinClientEmailChangeFlag(process.env.STUDIO_ROBIN_CLIENT_EMAIL_CHANGE_ENABLED)) {
    return { ok: false, error: 'Email review is not available in Robin chat.' } as const;
  }
  if (!isEnquiryId(id)) return stale;
  const { data, error } = await db.from('studio_clients').select('id,email').eq('id', id).maybeSingle();
  if (error || !data || data.email !== expectedEmail) return stale;
  const message = clientEmailReview(data.id, data.email, next);
  if (!message) return { ok: false, error: 'Enter a valid email different from the saved address.' } as const;

  const form = new FormData();
  form.set('message', message);
  // Explicit General prevents this review inheriting the owner's last project or room.
  form.set('studioProjectId', '');
  form.set('studioRoomId', '');
  const result = await sendChatMessage(form);
  if (!result.ok) return result;
  const reply = result.messages.find(({ author }) => author === 'michael');
  if (!reply || !isEnquiryId(reply.id)) {
    return { ok: false, error: 'Check Robin chat for the review before trying again.' } as const;
  }
  return { ok: true, replyId: reply.id } as const;
}
