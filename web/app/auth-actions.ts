'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../lib/access';
import { studioAuthConfigured } from '../lib/config';
import { isEmail } from '../lib/studio';
import { sessionClient } from '../lib/supabase';

export async function emailCode(form: FormData) {
  if (!studioAuthConfigured()) redirect('/sign-in');
  const email = String(form.get('email') ?? '').trim().toLowerCase();
  if (!isEmail(email)) redirect('/sign-in?status=email');
  const client = await sessionClient();
  await client.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
  redirect('/sign-in?status=sent');
}

export async function verifyCode(form: FormData) {
  if (!studioAuthConfigured()) redirect('/sign-in');
  const email = String(form.get('email') ?? '').trim().toLowerCase();
  const token = String(form.get('token') ?? '').trim();
  if (!isEmail(email) || !/^\d{6,10}$/.test(token)) redirect('/sign-in?status=code');
  const client = await sessionClient();
  const { error } = await client.auth.verifyOtp({ email, token, type: 'email' });
  if (error) redirect('/sign-in?status=code');
  redirect('/');
}

export async function verifyFactor(form: FormData) {
  const { db } = await requireMember(false);
  const factorId = String(form.get('factor') ?? '');
  const code = String(form.get('code') ?? '').trim();
  if (!/^\d{6}$/.test(code)) return { message: 'Enter the six-digit authenticator code.' };
  const { error } = await db.auth.mfa.challengeAndVerify({ factorId, code });
  if (error) return { message: 'The code could not be verified. Use the current code from your authenticator.' };
  redirect('/');
}

export async function beginFactor() {
  const { db, aal } = await requireMember(false);
  if (aal === 'aal2') redirect('/');
  const { data: list } = await db.auth.mfa.listFactors();
  if (!list || list.totp.length) return { message: 'Use your existing authenticator.' };
  for (const factor of list.all) {
    if (factor.factor_type === 'totp' && factor.status === 'unverified') await db.auth.mfa.unenroll({ factorId: factor.id });
  }
  const { data, error } = await db.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Own. Studio Desk', issuer: 'Own. Studio Desk' });
  if (error || !data) return { message: 'Could not set up the authenticator. Try again.' };
  return { factor: data.id, secret: data.totp.secret };
}

export async function signOut() {
  if (studioAuthConfigured()) await (await sessionClient()).auth.signOut({ scope: 'local' });
  redirect('/sign-in');
}
