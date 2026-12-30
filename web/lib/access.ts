import 'server-only';
import { cache } from 'react';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { mfaPath, requestedNext, signInPath } from './auth-next';
import { studioAuthConfigured } from './config';
import { checkSessionActive } from './auth-session-gate.ts';
import { recordAccessFailure } from './access-failures';
import { recordSecurityEvent } from './security-events';
import { recordSecurityFailure } from './security-alerts';
import { scheduleSessionTouch } from './session-touch-schedule';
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

/**
 * One member read per request. `requireMember` and the workspace shell (tour
 * state) both call this, so they share the same row and session check.
 */
const readMember = cache(async (uid: string) => {
  const db = await sessionClient();
  const { data, error } = await db.from('studio_members').select('role, enabled, tour_seen_at')
    .eq('user_id', uid).maybeSingle();
  return { db, member: error ? null : data };
});

/** True while a live, enabled member has not yet seen the first-login tour. */
export async function tourPendingFor(uid: string) {
  try {
    const { member } = await readMember(uid);
    return member != null && member.enabled === true && member.tour_seen_at == null;
  } catch {
    return false;
  }
}

/**
 * One claims read per request. The member gate and the workspace shell both
 * use this, so pages that do not pass an email or viewer to Shell never
 * repeat the Auth round trip.
 */
export const currentClaims = cache(async () => {
  try {
    const db = await sessionClient();
    const { data } = await db.auth.getClaims();
    const claims = data?.claims;
    if (!claims?.sub) return null;
    return { db, claims, uid: claims.sub, email: typeof claims.email === 'string' ? claims.email : undefined };
  } catch {
    return null;
  }
});

/** Claims for the shell header only. Never redirects and never throws. */
export async function currentAccount() {
  const session = await currentClaims();
  return session ? { email: session.email, uid: session.uid } : undefined;
}

/** Light identity read for the shell when it does not need the full member check. */
export async function signedInIdentity() {
  const session = await currentClaims();
  return { email: session?.email, uid: session?.uid };
}

const memberSession = cache(async () => {
  if (!studioAuthConfigured()) redirect(signInPath(await returnPath()));
  const session = await currentClaims();
  const claims = session?.claims;
  if (!claims?.sub) redirect(signInPath(await returnPath()));
  const db = session!.db;
  const { member } = await readMember(claims.sub);
  if (!member || !member.enabled || !['owner', 'staff'].includes(member.role)) {
    await recordAccessFailure({
      email: typeof claims.email === 'string' ? claims.email : null,
      userId: claims.sub,
      kind: member && !member.enabled ? 'disabled' : 'not_member'
    });
    redirect(signInPath(await returnPath(), 'denied'));
  }
  const sessionId = typeof claims.session_id === 'string' && claims.session_id.trim() ? claims.session_id : null;
  // A revoked session loses its refresh token at once. This check also refuses
  // an access token that is still inside its lifetime after another window
  // signed that session out. A missing claim or a failed check denies access.
  if (!(await authSessionActive(db, sessionId))) redirect(signInPath(await returnPath(), 'ended'));
  return { db, uid: claims.sub, sessionId, email: claims.email, owner: member.role === 'owner', aal: claims.aal };
});

export async function requireMember(requireMfa = true) {
  const session = await memberSession();
  if (requireMfa && session.aal !== 'aal2') redirect(mfaPath(await returnPath()));
  if (session.sessionId) scheduleSessionTouch(session.db);
  return session;
}
