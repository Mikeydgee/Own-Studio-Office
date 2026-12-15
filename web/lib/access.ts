import 'server-only';
import { redirect } from 'next/navigation';
import { studioAuthConfigured } from './config';
import { recordSecurityEvent } from './security-events';
import { recordSecurityFailure } from './security-alerts';
import { recordSessionTouch } from './session-touch';
import { sessionClient } from './supabase';

export async function authSessionActive(db: Awaited<ReturnType<typeof sessionClient>>, sessionId: unknown) {
  if (typeof sessionId !== 'string' || !sessionId) return true;
  try {
    const { data, error } = await db.rpc('studio_auth_session_active');
    if (error) {
      await recordSecurityFailure('session', 'active', error);
      return true;
    }
    if (data === false) {
      await recordSecurityEvent(db, 'session_denied', { surface: 'session' });
      return false;
    }
    return true;
  } catch {
    return true;
  }
}

export async function requireMember(requireMfa = true) {
  if (!studioAuthConfigured()) redirect('/sign-in');
  const db = await sessionClient();
  const { data } = await db.auth.getClaims();
  const claims = data?.claims;
  if (!claims?.sub) redirect('/sign-in');
  const { data: member } = await db.from('studio_members').select('role')
    .eq('user_id', claims.sub).eq('enabled', true).maybeSingle();
  if (!member || !['owner', 'staff'].includes(member.role)) redirect('/sign-in?status=denied');
  const sessionId = typeof claims.session_id === 'string' ? claims.session_id : null;
  // A revoked session loses its refresh token at once. This check also refuses
  // an access token that is still inside its lifetime after another window
  // signed that session out.
  if (sessionId && !(await authSessionActive(db, sessionId))) redirect('/sign-in?status=ended');
  if (requireMfa && claims.aal !== 'aal2') redirect('/mfa');
  if (sessionId) await recordSessionTouch(db);
  return { db, uid: claims.sub, sessionId, email: claims.email, owner: member.role === 'owner', aal: claims.aal };
}
