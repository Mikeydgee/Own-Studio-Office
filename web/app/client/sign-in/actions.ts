'use server';

import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { recordAccessFailure } from '../../../lib/access-failures';
import { normalizeSignInEmail } from '../../../lib/auth-next';
import { clientAddress, takeAuthAttempt, turnstileConfigured, verifyTurnstile } from '../../../lib/auth-throttle';
import { SIGNIN_EMAIL_COOKIE, signinEmailCookieOptions } from '../../../lib/signin-email.ts';
import { clientViewerEnabled, clientViewerOtpEnabled, safeClientPath } from '../../../lib/client-viewer';
import { studioAuthConfigured } from '../../../lib/config';
import { isEmail } from '../../../lib/studio';
import { sessionClient, systemClient } from '../../../lib/supabase';

function signInUrl(next: string, status: string, email?: unknown) {
  const query = new URLSearchParams({ next, status });
  const clean = normalizeSignInEmail(email);
  if (clean) query.set('email', clean);
  return `/client/sign-in?${query.toString()}`;
}

async function rememberEmail(email: string) {
  const store = await cookies();
  store.set(SIGNIN_EMAIL_COOKIE.client, email, signinEmailCookieOptions(process.env.NODE_ENV === 'production'));
}

async function forgetEmail() {
  const store = await cookies();
  store.delete(SIGNIN_EMAIL_COOKIE.client);
}

async function clientGuard(form: FormData, kind: 'emailRequest' | 'emailVerify', email: string) {
  const db = await sessionClient();
  const incoming = await headers();
  const ip = clientAddress((name) => incoming.get(name));
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (turnstileConfigured(secret) &&
    !(await verifyTurnstile(secret!, String(form.get('cf-turnstile-response') ?? ''), ip))) return null;
  if (await takeAuthAttempt(db, kind, ip) !== 'allowed') {
    await recordAccessFailure({ email, kind: kind === 'emailRequest' ? 'request_throttle' : 'verify_throttle', ip });
    return null;
  }
  return db;
}

export async function requestClientCode(form: FormData) {
  const next = safeClientPath(form.get('next'));
  if (!clientViewerEnabled() || !clientViewerOtpEnabled() || !studioAuthConfigured()) redirect(signInUrl(next, 'unavailable'));
  const email = String(form.get('email') ?? '').trim().toLowerCase();
  if (!isEmail(email) || email.length > 254) redirect(signInUrl(next, 'email'));
  const db = await clientGuard(form, 'emailRequest', email);
  if (!db) redirect(signInUrl(next, 'unavailable', email));
  await rememberEmail(email);
  let sendFailed = false;
  try {
    const allowed = await systemClient().rpc('studio_client_access_request_allowed', { p_email: email });
    if (!allowed.error && allowed.data === true) {
      const { error } = await db.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
      if (error) sendFailed = true;
    }
  } catch {
    // An ineligible address and a provider failure receive the same response.
    sendFailed = true;
  }
  if (sendFailed) redirect(signInUrl(next, 'unavailable', email));
  redirect(signInUrl(next, 'sent', email));
}

export async function verifyClientCode(form: FormData) {
  const next = safeClientPath(form.get('next'));
  if (!clientViewerEnabled() || !clientViewerOtpEnabled() || !studioAuthConfigured()) redirect(signInUrl(next, 'unavailable'));
  const email = String(form.get('email') ?? '').trim().toLowerCase();
  const code = String(form.get('code') ?? '').trim();
  if (!isEmail(email) || email.length > 254 || !/^\d{6,10}$/.test(code)) redirect(signInUrl(next, 'invalid', email));
  const db = await clientGuard(form, 'emailVerify', email);
  if (!db) redirect(signInUrl(next, 'unavailable', email));
  try {
    const allowed = await systemClient().rpc('studio_client_access_request_allowed', { p_email: email });
    if (allowed.error || allowed.data !== true) throw new Error('Account unavailable');
    const { error } = await db.auth.verifyOtp({ email, token: code, type: 'email' });
    if (error) throw error;
  } catch {
    await recordAccessFailure({ email, kind: 'client_code' });
    redirect(signInUrl(next, 'invalid', email));
  }
  await forgetEmail();
  redirect(next);
}

export async function leaveClientViewer() {
  if (studioAuthConfigured()) await (await sessionClient()).auth.signOut({ scope: 'local' });
  redirect('/client/sign-in');
}
