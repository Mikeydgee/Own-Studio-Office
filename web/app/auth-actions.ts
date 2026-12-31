'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { requireMember } from '../lib/access';
import { safeNextPath, signInPath } from '../lib/auth-next';
import { clientAddress, takeAuthAttempt, THROTTLE_MESSAGE, turnstileConfigured, verifyTurnstile } from '../lib/auth-throttle';
import { studioAuthConfigured } from '../lib/config';
import { isEmail } from '../lib/studio';
import { sessionClient } from '../lib/supabase';

async function guard(action: 'emailRequest' | 'emailVerify', form: FormData) {
  const incoming = await headers();
  const ip = clientAddress((name) => incoming.get(name));
  const client = await sessionClient();
  if (turnstileConfigured()) {
    const token = String(form.get('cf-turnstile-response') ?? '');
    if (!(await verifyTurnstile(process.env.TURNSTILE_SECRET_KEY!, token, ip))) return { ip, client, rejected: 'turnstile' as const };
  }
  const outcome = await takeAuthAttempt(client, action, ip);
  if (outcome === 'limited') return { ip, client, rejected: 'limited' as const };
  return { ip, client, rejected: null };
}

export async function emailCode(form: FormData) {
  const next = safeNextPath(form.get('next'));
  if (!studioAuthConfigured()) redirect(signInPath(next));
  const email = String(form.get('email') ?? '').trim().toLowerCase();
  if (!isEmail(email)) redirect(signInPath(next, 'email'));
  const { client, rejected } = await guard('emailRequest', form);
  if (rejected) redirect(signInPath(next, rejected === 'limited' ? 'limited' : 'challenge'));
  const { error } = await client.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
  if (error) redirect(signInPath(next, 'unavailable', email));
  redirect(signInPath(next, 'sent', email));
}

export async function verifyCode(form: FormData) {
  const next = safeNextPath(form.get('next'));
  if (!studioAuthConfigured()) redirect(signInPath(next));
  const email = String(form.get('email') ?? '').trim().toLowerCase();
  const token = String(form.get('token') ?? '').trim();
  if (!isEmail(email) || !/^\d{6,10}$/.test(token)) redirect(signInPath(next, 'code', email));
  const { client, rejected } = await guard('emailVerify', form);
  if (rejected) redirect(signInPath(next, rejected === 'limited' ? 'limited' : 'challenge', email));
  const { error } = await client.auth.verifyOtp({ email, token, type: 'email' });
  if (error) redirect(signInPath(next, 'code', email));
  redirect(next);
}

export async function verifyFactor(form: FormData) {
  const next = safeNextPath(form.get('next'));
  const { db } = await requireMember(false);
  const factorId = String(form.get('factor') ?? '');
  const code = String(form.get('code') ?? '').trim();
  if (!/^\d{6}$/.test(code)) return { message: 'Enter the six-digit authenticator code.' };
  const incoming = await headers();
  const attempt = await takeAuthAttempt(db, 'mfaVerify', clientAddress((name) => incoming.get(name)));
  if (attempt === 'limited') return { message: THROTTLE_MESSAGE };
  const { error } = await db.auth.mfa.challengeAndVerify({ factorId, code });
  if (error) return { message: 'The code could not be verified. Use the current code from your authenticator.' };
  redirect(next);
}

export async function beginFactor() {
  const { db, aal } = await requireMember(false);
  if (aal === 'aal2') redirect('/');
  const incoming = await headers();
  const attempt = await takeAuthAttempt(db, 'mfaEnroll', clientAddress((name) => incoming.get(name)));
  if (attempt === 'limited') return { message: THROTTLE_MESSAGE };
  const { data: list } = await db.auth.mfa.listFactors();
  if (!list || list.totp.length) return { message: 'Use your existing authenticator.' };
  for (const factor of list.all) {
    if (factor.factor_type === 'totp' && factor.status === 'unverified') await db.auth.mfa.unenroll({ factorId: factor.id });
  }
  const { data, error } = await db.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Own. Studio Desk', issuer: 'Own. Studio Desk' });
  if (error || !data) return { message: 'Could not set up the authenticator. Try again.' };
  return { factor: data.id, secret: data.totp.secret };
}

export async function signOut(form?: FormData) {
  const next = form ? safeNextPath(form.get('next')) : '/';
  if (studioAuthConfigured()) await (await sessionClient()).auth.signOut({ scope: 'local' });
  redirect(signInPath(next));
}
