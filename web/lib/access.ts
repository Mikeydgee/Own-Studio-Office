import 'server-only';
import { redirect } from 'next/navigation';
import { studioAuthConfigured } from './config';
import { checkSessionActive } from './auth-session-gate.ts';
import { recordAccessFailure } from './access-failures';
import { recordSecurityEvent } from './security-events';
import { recordSecurityFailure } from './security-alerts';
import { recordSessionTouch } from './session-touch';
import { sessionClient } from './supabase';

export async function authSessionActive(db: Awaited<ReturnType<typeof sessionClient>>, sessionId: unknown) {
  return checkSessionActive(db, sessionId, {
    onError: (error) => recordSecurityFailure('session', 'active', error),
    onDenied: () => recordSecurityEvent(db, 'session_denied', { surface: 'session' })
  });
}

export async function requireMember(requireMfa = true) {
  if (!studioAuthConfigured()) redirect('/sign-in');
  const db = await sessionClient();
  const { data } = await db.auth.getClaims();
  const claims = data?.claims;
  if (!claims?.sub) redirect('/sign-in');
  const { data: member } = await db.from('studio_members').select('role, enabled')
    .eq('user_id', claims.sub).maybeSingle();
  if (!member || !member.enabled || !['owner', 'staff'].includes(member.role)) {
    await recordAccessFailure({
      email: typeof claims.email === 'string' ? claims.email : null,
      userId: claims.sub,
      kind: member && !member.enabled ? 'disabled' : 'not_member'
    });
    redirect('/sign-in?status=denied');
  }
  const sessionId = typeof claims.session_id === 'string' && claims.session_id.trim() ? claims.session_id : null;
  // A revoked session loses its refresh token at once. This check also refuses
  // an access token that is still inside its lifetime after another window
  // signed that session out. A missing claim or a failed check denies access.
  if (!(await authSessionActive(db, sessionId))) redirect('/sign-in?status=ended');
  if (requireMfa && claims.aal !== 'aal2') redirect('/mfa');
  if (sessionId) await recordSessionTouch(db);
  return { db, uid: claims.sub, sessionId, email: claims.email, owner: member.role === 'owner', aal: claims.aal };
}
