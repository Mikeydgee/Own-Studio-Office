'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireMember } from '../lib/access';
import { recordSecurityEvent } from '../lib/security-events';
import { systemClient } from '../lib/supabase';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function requireOwner() {
  const member = await requireMember();
  if (!member.owner) redirect('/?notice=denied');
  return member;
}

export async function revokeMemberSessions(form: FormData) {
  const { db } = await requireOwner();
  const user = String(form.get('member') ?? '');
  if (!uuid.test(user)) redirect('/integrations/access?notice=missing');
  const { data, error } = await db.rpc('studio_owner_revoke_member_sessions', { p_user: user, p_keep_session: null });
  if (error) redirect('/integrations/access?notice=unavailable');
  const count = typeof data === 'number' ? data : 0;
  if (count > 0) await recordSecurityEvent(db, 'session_revoked', { target: user, count, reason: 'owner_access' });
  revalidatePath('/integrations/access');
  redirect(count > 0 ? '/integrations/access?notice=sessions' : '/integrations/access?notice=missing');
}

export async function setMemberEnabled(form: FormData) {
  const { db } = await requireOwner();
  const user = String(form.get('member') ?? '');
  const enabled = String(form.get('enabled') ?? '') === 'true';
  if (!uuid.test(user)) redirect('/integrations/access?notice=missing');
  const { data, error } = await db.rpc('studio_owner_set_member_enabled', { p_user: user, p_enabled: enabled });
  if (error) redirect('/integrations/access?notice=unavailable');
  if (!data) redirect('/integrations/access?notice=refused');
  await recordSecurityEvent(db, 'session_revoked', { target: user, reason: enabled ? 'access_enabled' : 'access_disabled', count: enabled ? 0 : 1 });
  revalidatePath('/integrations/access');
  redirect(enabled ? '/integrations/access?notice=enabled' : '/integrations/access?notice=disabled');
}

export async function removeMemberPasskey(form: FormData) {
  const { db } = await requireOwner();
  const user = String(form.get('member') ?? '');
  const passkey = String(form.get('passkey') ?? '');
  if (!uuid.test(user) || !uuid.test(passkey)) redirect('/integrations/access?notice=missing');
  // The owner check above runs before any service-role call.
  const { error } = await systemClient().auth.admin.passkey.deletePasskey({ userId: user, passkeyId: passkey });
  if (error) redirect('/integrations/access?notice=missing');
  await recordSecurityEvent(db, 'passkey_removed', { target: user, passkey_id: passkey, reason: 'owner_access' });
  revalidatePath('/integrations/access');
  redirect('/integrations/access?notice=passkey');
}
