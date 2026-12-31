import 'server-only';
import { cache } from 'react';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { after } from 'next/server';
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

/**
 * PERF-13: one claims read per request. The page member check, the shell and
 * the owner notice bar share the same cached result.
 */
const readClaims = cache(async () => {
  try {
    const db = await sessionClient();
    const { data } = await db.auth.getClaims();
    return data?.claims;
  } catch {
    return undefined;
  }
});

const readIdentity = cache(async () => {
  const claims = await readClaims();
  return { email: typeof claims?.email === 'string' ? claims.email : undefined,
    uid: typeof claims?.sub === 'string' ? claims.sub : undefined };
});

/** Light identity read for the shell when it does not need the full member check. */
export async function signedInIdentity() {
  return readIdentity();
}

type MemberResult =
  | { ok: true; member: { db: Awaited<ReturnType<typeof sessionClient>>; uid: string; sessionId: string | null;
    email: string | undefined; owner: boolean; aal: string | undefined } }
  | { ok: false; to: string };

/**
 * PERF-13: member, session and touch run once per request, however many
 * server components call requireMember.
 */
const loadMember = cache(async (): Promise<MemberResult> => {
  if (!studioAuthConfigured()) return { ok: false, to: signInPath(await returnPath()) };
  const db = await sessionClient();
  const claims = await readClaims();
  if (!claims?.sub) return { ok: false, to: signInPath(await returnPath()) };
  const { data: member } = await db.from('studio_members').select('role')
    .eq('user_id', claims.sub).eq('enabled', true).maybeSingle();
  if (!member || !['owner', 'staff'].includes(member.role)) {
    return { ok: false, to: signInPath(await returnPath(), 'denied') };
  }
  const sessionId = typeof claims.session_id === 'string' && claims.session_id.trim() ? claims.session_id : null;
  // A revoked session loses its refresh token at once. This check also refuses
  // an access token that is still inside its lifetime after another window
  // signed that session out. A missing claim or a failed check denies access.
  if (!(await authSessionActive(db, sessionId))) {
    return { ok: false, to: signInPath(await returnPath(), 'ended') };
  }
  if (sessionId) after(() => recordSessionTouch(db));
  return { ok: true, member: {
    db, uid: claims.sub, sessionId, email: claims.email,
    owner: member.role === 'owner', aal: claims.aal
  } };
});

export async function requireMember(requireMfa = true) {
  const result = await loadMember();
  if (!result.ok) redirect(result.to);
  const { member } = result;
  if (requireMfa && member.aal !== 'aal2') redirect(mfaPath(await returnPath()));
  return member;
}
