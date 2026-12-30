'use server';

import { cookies, headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { requireMember } from '../lib/access';
import { passkeyErrorMessage, parseUserAgent } from '../lib/auth-sessions';
import { passkeyFailureSubject, recordAccessFailure } from '../lib/access-failures';
import { clientAddress, takeAuthAttempt, THROTTLE_MESSAGE } from '../lib/auth-throttle';
import { normalizeSigninEmail, SIGNIN_EMAIL_COOKIE } from '../lib/signin-email';
import { studioAuthConfigured } from '../lib/config';
import { recordSecurityFailure, errorClass } from '../lib/security-alerts';
import { recordSecurityEvent } from '../lib/security-events';
import { sendSecurityNotice } from '../lib/security-notify';
import { sessionClient } from '../lib/supabase';

type RegistrationParams = Parameters<Awaited<ReturnType<typeof sessionClient>>['auth']['passkey']['verifyRegistration']>[0];
type AuthenticationParams = Parameters<Awaited<ReturnType<typeof sessionClient>>['auth']['passkey']['verifyAuthentication']>[0];

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A cancelled or timed-out browser prompt is user action, not an attack. */
function passkeyAttemptCancelled(error: unknown) {
  const value = error as { code?: unknown; name?: unknown; message?: unknown } | null;
  return /abort|cancel|not allowed|timed out/i.test(`${value?.code ?? ''} ${value?.name ?? ''} ${value?.message ?? ''}`);
}

/**
 * Record a failed passkey verification in the failure table so repeated
 * guessing appears in the owner's account security view and anomaly rules.
 * The sign-in email cookie, when present, attributes it to the member;
 * otherwise a stable credential bucket is used. Never blocks sign-in.
 */
async function notePasskeyFailure(credential: Record<string, unknown>, challengeId: string) {
  try {
    const incoming = await headers();
    const store = await cookies();
    const email = normalizeSigninEmail(store.get(SIGNIN_EMAIL_COOKIE.staff)?.value);
    await recordAccessFailure({
      email,
      subject: email ? null : passkeyFailureSubject(credential, challengeId),
      kind: 'passkey',
      ip: clientAddress((name) => incoming.get(name))
    });
  } catch {
    // Failure recording is best effort and must not change the sign-in reply.
  }
}

async function deviceLabel() {
  const incoming = await headers();
  const info = parseUserAgent(incoming.get('user-agent'));
  return info.os === 'Unknown device' && info.browser === 'Unknown browser'
    ? 'Unknown device' : `${info.browser} on ${info.os}`;
}

export async function passkeySignInOptions() {
  if (!studioAuthConfigured()) return { message: 'Studio sign-in is not configured.' };
  try {
    const client = await sessionClient();
    const incoming = await headers();
    const outcome = await takeAuthAttempt(client, 'passkeyOptions', clientAddress((name) => incoming.get(name)));
    if (outcome === 'limited') return { message: THROTTLE_MESSAGE };
    const { data, error } = await client.auth.passkey.startAuthentication();
    if (error || !data?.challenge_id) {
      await recordSecurityFailure('passkey', 'sign_in_options', error);
      return { message: passkeyErrorMessage(error) };
    }
    return { challengeId: data.challenge_id, options: data.options };
  } catch (error) {
    await recordSecurityFailure('passkey', 'sign_in_options', error);
    return { message: 'The passkey step could not start. Try again or use the email code.' };
  }
}

export async function passkeySignInVerify(challengeId: string, credential: Record<string, unknown>) {
  if (!studioAuthConfigured() || !challengeId) return { message: 'The passkey step could not finish. Try again.' };
  try {
    const client = await sessionClient();
    const incoming = await headers();
    const outcome = await takeAuthAttempt(client, 'passkeyVerify', clientAddress((name) => incoming.get(name)));
    if (outcome === 'limited') return { message: THROTTLE_MESSAGE };
    const { error } = await client.auth.passkey.verifyAuthentication({
      challengeId, credential
    } as unknown as AuthenticationParams);
    if (error) {
      // A cancelled prompt is normal; only failed verifications count.
      if (!passkeyAttemptCancelled(error)) {
        await notePasskeyFailure(credential, challengeId);
        if (String((error as { code?: string }).code ?? '').includes('challenge')) {
          await recordSecurityFailure('passkey', 'sign_in_verify', error);
        }
      }
      return { message: passkeyErrorMessage(error) };
    }
    return { ok: true as const };
  } catch (error) {
    await notePasskeyFailure(credential, challengeId);
    await recordSecurityFailure('passkey', 'sign_in_verify', error);
    return { message: 'The passkey step could not finish. Try again or use the email code.' };
  }
}

export async function passkeyRegisterOptions() {
  const { db } = await requireMember();
  try {
    const { data, error } = await db.auth.passkey.startRegistration();
    if (error || !data?.challenge_id) {
      await recordSecurityFailure('passkey', 'register_options', error);
      return { message: passkeyErrorMessage(error) };
    }
    return { challengeId: data.challenge_id, options: data.options };
  } catch (error) {
    await recordSecurityFailure('passkey', 'register_options', error);
    return { message: 'Passkey setup could not start. Try again.' };
  }
}

export async function passkeyRegisterVerify(challengeId: string, credential: Record<string, unknown>) {
  const { db, uid, email } = await requireMember();
  if (!challengeId) return { message: 'Passkey setup could not finish. Try again.' };
  try {
    const { data, error } = await db.auth.passkey.verifyRegistration({
      challengeId, credential
    } as unknown as RegistrationParams);
    if (error || !data) {
      // A cancelled or timed-out prompt is user action, not a provider fault.
      if (!error || !passkeyAttemptCancelled(error)) {
        await recordSecurityFailure('passkey', 'register_verify', error);
      }
      return { message: passkeyErrorMessage(error) };
    }
    await recordSecurityEvent(db, 'passkey_added', { passkey_id: data.id });
    await sendSecurityNotice({ userId: uid, email, event: 'passkey_added', device: await deviceLabel() });
    revalidatePath('/security');
    return { passkey: { id: data.id, friendly_name: data.friendly_name, created_at: data.created_at } };
  } catch (error) {
    await recordSecurityFailure('passkey', 'register_verify', error);
    return { message: 'Passkey setup could not finish on this device. Try again.' };
  }
}

export async function passkeyRename(passkeyId: string, friendlyName: string) {
  const { db, uid, email } = await requireMember();
  const name = friendlyName.trim();
  if (!uuid.test(passkeyId)) return { message: 'That passkey was not found.' };
  if (!name || name.length > 120 || /[\u0000-\u001f\u007f]/.test(name)) {
    return { message: 'Enter a passkey name between 1 and 120 characters.' };
  }
  try {
    const { data, error } = await db.auth.passkey.update({ passkeyId, friendlyName: name });
    if (error || !data) {
      await recordSecurityFailure('passkey', 'rename', error);
      return { message: passkeyErrorMessage(error) };
    }
    await recordSecurityEvent(db, 'passkey_renamed', { passkey_id: passkeyId, name_length: name.length });
    await sendSecurityNotice({ userId: uid, email, event: 'passkey_renamed', device: await deviceLabel() });
    revalidatePath('/security');
    return { passkey: data };
  } catch (error) {
    await recordSecurityFailure('passkey', 'rename', error);
    return { message: 'The passkey name could not be saved. Try again.' };
  }
}

export async function passkeyRemove(passkeyId: string) {
  const { db, uid, email } = await requireMember();
  if (!uuid.test(passkeyId)) return { message: 'That passkey was not found.' };
  try {
    const { error } = await db.auth.passkey.delete({ passkeyId });
    if (error) {
      await recordSecurityFailure('passkey', 'remove', error);
      return { message: passkeyErrorMessage(error) };
    }
    await recordSecurityEvent(db, 'passkey_removed', { passkey_id: passkeyId });
    await sendSecurityNotice({ userId: uid, email, event: 'passkey_removed', device: await deviceLabel() });
    revalidatePath('/security');
    return { ok: true as const };
  } catch (error) {
    await recordSecurityFailure('passkey', 'remove', error);
    return { message: 'The passkey could not be removed. Try again.' };
  }
}
