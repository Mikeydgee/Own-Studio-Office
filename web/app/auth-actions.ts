'use server';

import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { requireMember } from '../lib/access';
import { recordAccessFailure } from '../lib/access-failures';
import { clientAddress, takeAuthAttempt, turnstileConfigured, verifyTurnstile } from '../lib/auth-throttle';
import { studioAuthConfigured } from '../lib/config';
import { MFA_LIMIT_MESSAGE, withMfaThrottle } from '../lib/mfa-attempt.ts';
import { SIGNIN_EMAIL_COOKIE, signinEmailCookieOptions } from '../lib/signin-email.ts';
import { isEmail } from '../lib/studio';
import { sessionClient } from '../lib/supabase';

async function rememberEmail(email: string) {
  const store = await cookies();
  store.set(SIGNIN_EMAIL_COOKIE.staff, email, signinEmailCookieOptions(process.env.NODE_ENV === 'production'));
}

async function forgetEmail() {
  const store = await cookies();
  store.delete(SIGNIN_EMAIL_COOKIE.staff);
}

async function guard(action: 'emailRequest' | 'emailVerify', form: FormData, email: string) {
  const incoming = await headers();
  const ip = clientAddress((name) => incoming.get(name));
  const client = await sessionClient();
  if (turnstileConfigured()) {
    const token = String(form.get('cf-turnstile-response') ?? '');
    if (!(await verifyTurnstile(process.env.TURNSTILE_SECRET_KEY!, token, ip))) return { ip, client, rejected: 'turnstile' as const };
  }
  const outcome = await takeAuthAttempt(client, action, ip);
  if (outcome === 'limited') {
    await recordAccessFailure({ email, kind: action === 'emailRequest' ? 'request_throttle' : 'verify_throttle', ip });
    return { ip, client, rejected: 'limited' as const };
  }
  return { ip, client, rejected: null as 'turnstile' | 'limited' | null };
}

export async function emailCode(form: FormData) {
  if (!studioAuthConfigured()) redirect('/sign-in');
  const email = String(form.get('email') ?? '').trim().toLowerCase();
  if (!isEmail(email)) redirect('/sign-in?status=email');
  const { client, rejected } = await guard('emailRequest', form, email);
  if (rejected) redirect(rejected === 'limited' ? '/sign-in?status=limited' : '/sign-in?status=challenge');
  await rememberEmail(email);
  await client.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
  redirect('/sign-in?status=sent');
}

export async function verifyCode(form: FormData) {
  if (!studioAuthConfigured()) redirect('/sign-in');
  const email = String(form.get('email') ?? '').trim().toLowerCase();
  const token = String(form.get('token') ?? '').trim();
  if (!isEmail(email)) redirect('/sign-in?status=email');
  // Count the attempt before looking at the code shape, so malformed codes
  // cannot write failure rows without consuming the per-IP throttle.
  const { client, rejected, ip } = await guard('emailVerify', form, email);
  if (rejected) redirect(rejected === 'limited' ? '/sign-in?status=limited' : '/sign-in?status=challenge');
  if (!/^\d{6,10}$/.test(token)) {
    await recordAccessFailure({ email, kind: 'email_code', ip });
    redirect('/sign-in?status=code');
  }
  const { error } = await client.auth.verifyOtp({ email, token, type: 'email' });
  if (error) {
    await recordAccessFailure({ email, kind: 'email_code', ip });
    redirect('/sign-in?status=code');
  }
  await forgetEmail();
  redirect('/');
}

export async function verifyFactor(form: FormData) {
  const { db, uid, email } = await requireMember(false);
  const factorId = String(form.get('factor') ?? '');
  const code = String(form.get('code') ?? '').trim();
  const incoming = await headers();
  const ip = clientAddress((name) => incoming.get(name));
  const attempt = await withMfaThrottle(db, 'mfaVerify', uid, ip, async () => {
    if (!/^\d{6}$/.test(code)) return 'format' as const;
    const { error } = await db.auth.mfa.challengeAndVerify({ factorId, code });
    return error ? 'rejected' as const : 'ok' as const;
  });
  if (!attempt.ran) return { message: MFA_LIMIT_MESSAGE };
  if (attempt.value === 'format') {
    await recordAccessFailure({ email, userId: uid, kind: 'mfa_code' });
    return { message: 'Enter the six-digit authenticator code.' };
  }
  if (attempt.value === 'rejected') {
    await recordAccessFailure({ email, userId: uid, kind: 'mfa_code' });
    return { message: 'The code could not be verified. Use the current code from your authenticator.' };
  }
  redirect('/');
}

export async function beginFactor() {
  const { db, aal, uid } = await requireMember(false);
  if (aal === 'aal2') redirect('/');
  const incoming = await headers();
  const ip = clientAddress((name) => incoming.get(name));
  const attempt = await withMfaThrottle(db, 'mfaEnroll', uid, ip, async () => {
    const { data: list, error: listError } = await db.auth.mfa.listFactors();
    if (listError) return { message: 'Could not set up the authenticator. Try again.' };
    if (!list || list.totp.length) return { message: 'Use your existing authenticator.' };
    for (const factor of list.all) {
      if (factor.factor_type === 'totp' && factor.status === 'unverified') await db.auth.mfa.unenroll({ factorId: factor.id });
    }
    const { data, error } = await db.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Own. Studio Desk', issuer: 'Own. Studio Desk' });
    if (error || !data) return { message: 'Could not set up the authenticator. Try again.' };
    return { factor: data.id, secret: data.totp.secret };
  });
  if (!attempt.ran) return { message: MFA_LIMIT_MESSAGE };
  return attempt.value;
}

export async function signOut() {
  if (studioAuthConfigured()) await (await sessionClient()).auth.signOut({ scope: 'local' });
  redirect('/sign-in');
}

