import Link from 'next/link';
import Script from 'next/script';
import { redirect } from 'next/navigation';
import { emailCode, verifyCode } from '../auth-actions';
import { AuthShell } from '../auth-shell';
import { normalizeSignInEmail, safeNextPath, signInPath } from '../../lib/auth-next';
import { sampleEnabled } from '../../lib/web-security';
import { studioAuthConfigured } from '../../lib/config';
import { turnstileConfigured } from '../../lib/auth-throttle';
import { sessionClient } from '../../lib/supabase';
import { PasskeySignIn } from './passkey-button';
import { SignInSubmitButton } from './submit-button';
import { NextHash } from '../next-hash';

export const dynamic = 'force-dynamic';

export default async function SignIn({ searchParams }: { searchParams: Promise<{ status?: string; next?: string; email?: string }> }) {
  const { status, next: requested, email: requestedEmail } = await searchParams;
  const next = safeNextPath(requested);
  const email = normalizeSignInEmail(requestedEmail);
  const configured = studioAuthConfigured();
  if (configured && next !== '/') {
    const { data } = await (await sessionClient()).auth.getClaims();
    if (data?.claims?.aal === 'aal2') redirect(next);
  }
  const verify = status === 'sent' || status === 'code';
  const turnstile = turnstileConfigured();
  const sample = sampleEnabled(process.env.NODE_ENV, process.env.STUDIO_DEMO_ENABLED, configured);
  return <AuthShell>
    <p className="eyebrow">Private workspace</p>
    <h1>Studio sign-in</h1>
    {!configured ? <>
      <p>Connect the Studio Desk Supabase project to enable staff sign-in.</p>
      {sample && <Link className="button" href="/preview">View sample workspace</Link>}
    </> : <>
      <p>{verify ? 'If your account is registered, a code will arrive by email.' : 'Use a passkey, or request a sign-in code by email.'}</p>
      {sample && <p className="auth-sample"><Link className="button secondary" href="/preview">Open sample workspace</Link></p>}
      {status === 'denied' && <p role="alert" className="notice">This account does not have access to Studio Desk.</p>}
      {status === 'email' && <p role="alert" className="notice">Enter a valid studio email address.</p>}
      {status === 'code' && <p role="alert" className="notice">The sign-in code was invalid or expired.</p>}
      {status === 'unavailable' && <p role="alert" className="notice">Sign-in is temporarily unavailable. Try again in a moment.</p>}
      {status === 'ended' && <p role="alert" className="notice">That session was signed out. Sign in again to continue.</p>}
      {status === 'limited' && <p role="alert" className="notice">Too many attempts. Wait a few minutes and try again.</p>}
      {status === 'challenge' && <p role="alert" className="notice">The sign-in check did not pass. Try again.</p>}
      {!verify && <><PasskeySignIn next={next} /><p className="auth-divider"><span>or use an email code</span></p></>}
      <form className="stack" action={verify ? verifyCode : emailCode}>
        {next !== '/' && <input type="hidden" name="next" value={next} />}
        <label>Studio email<input name="email" type="email" required maxLength={254} autoComplete="email" defaultValue={email ?? ''} /></label>
        {verify && <label>Email code<input name="token" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,10}" required /></label>}
        <SignInSubmitButton idle={verify ? 'Verify email code' : 'Email me a code'} pending={verify ? 'Verifying…' : 'Sending…'} />
        {turnstile && <div className="cf-turnstile" data-sitekey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? ''} data-response-field-name="cf-turnstile-response" />}
      </form>
      {turnstile && <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js" strategy="afterInteractive" />}
      {verify && <><Link className="text-link" href={signInPath(next)}>Use another email</Link>{' · '}<Link className="text-link" href={signInPath(next)}>Use a passkey or request a new code</Link></>}
      <NextHash />
    </>}
  </AuthShell>;
}
