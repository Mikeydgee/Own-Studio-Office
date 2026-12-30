'use server';

import { headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireMember } from '../lib/access';
import { parseUserAgent } from '../lib/auth-sessions';
import { recordSecurityEvent } from '../lib/security-events';
import { recordSecurityFailure } from '../lib/security-alerts';
import { sendSecurityNotice } from '../lib/security-notify';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function deviceLabel() {
  const incoming = await headers();
  const info = parseUserAgent(incoming.get('user-agent'));
  return info.os === 'Unknown device' && info.browser === 'Unknown browser'
    ? 'Unknown device' : `${info.browser} on ${info.os}`;
}

export async function revokeSession(form: FormData) {
  const { db, uid, email } = await requireMember();
  const session = String(form.get('session') ?? '');
  if (!uuid.test(session)) redirect('/security?notice=missing');
  const { data, error } = await db.rpc('studio_auth_session_revoke', { p_session: session });
  if (error) {
    await recordSecurityFailure('session', 'revoke', error);
    redirect('/security?notice=unavailable');
  }
  const outcome = typeof data === 'string' ? data : 'missing';
  revalidatePath('/security');
  if (outcome === 'current') redirect('/security?notice=current');
  if (outcome === 'revoked') {
    await recordSecurityEvent(db, 'session_revoked', { session });
    await sendSecurityNotice({ userId: uid, email, event: 'session_revoked', device: await deviceLabel() });
    redirect('/security?notice=revoked');
  }
  redirect('/security?notice=missing');
}

export async function revokeOtherSessions() {
  const { db, uid, email } = await requireMember();
  const { data, error } = await db.rpc('studio_auth_session_revoke_others');
  if (error) {
    await recordSecurityFailure('session', 'revoke_others', error);
    redirect('/security?notice=unavailable');
  }
  const count = typeof data === 'number' ? data : 0;
  revalidatePath('/security');
  if (count > 0) {
    await recordSecurityEvent(db, 'session_revoked', { count });
    await sendSecurityNotice({ userId: uid, email, event: 'sessions_revoked', count, device: await deviceLabel() });
  }
  redirect(count > 0 ? '/security?notice=revoked-others' : '/security?notice=none');
}
