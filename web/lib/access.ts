import 'server-only';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { mfaPath, requestedNext, signInPath } from './auth-next';
import { studioAuthConfigured } from './config';
import { checkSessionActive } from './auth-session-gate.ts';
import { recordSecurityEvent } from './security-events';
import { recordSecurityFailure } from './security-alerts';
import { recordSessionTouch } from './session-touch';
import { sessionClient } from './supabase';

async function returnPath() {
  const store = await headers();
  return requestedNext(store.get('x-studio-path'));
}

export async function authSessionActive(db: Awaited<ReturnType<typeof sessionClient>>, sessionId: unknown) {
  return checkSessionActive(db, sessionId, {
    onError: (error) => recordSecurityFailure('session', 'active', error),
    onDenied: () => recordSecurityEvent(db, 'session_denied', { surface: 'session' })
  });
}

export async function requireMember(requireMfa = true) {
  if (!studioAuthConfigured()) redirect(signInPath(await returnPath()));
  const db = await sessionClient();
  const { data } = await db.auth.getClaims();
  const claims = data?.claims;
  if (!claims?.sub) redirect(signInPath(await returnPath()));
  const { data: member } = await db.from('studio_members').select('role')
    .eq('user_id', claims.sub).eq('enabled', true).maybeSingle();
  if (!member || !['owner', 'staff'].includes(member.role)) redirect(signInPath(await returnPath(), 'denied'));
  const sessionId = typeof claims.session_id === 'string' && claims.session_id.trim() ? claims.session_id : null;
  // A revoked session loses its refresh token at once. This check also refuses
  // an access token that is still inside its lifetime after another window
  // signed that session out. A missing claim or a failed check denies access.
  if (!(await authSessionActive(db, sessionId))) redirect(signInPath(await returnPath(), 'ended'));
  if (requireMfa && claims.aal !== 'aal2') redirect(mfaPath(await returnPath()));
  if (sessionId) await recordSessionTouch(db);
  return { db, uid: claims.sub, sessionId, email: claims.email, owner: member.role === 'owner', aal: claims.aal };
}
