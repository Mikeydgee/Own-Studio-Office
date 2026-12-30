import Link from 'next/link';
import Script from 'next/script';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { emailCode, verifyCode } from '../auth-actions';
import { AuthShell } from '../auth-shell';
import { normalizeSignInEmail, safeNextPath, signInPath } from '../../lib/auth-next';
import { sampleEnabled } from '../../lib/web-security';
import { studioAuthConfigured } from '../../lib/config';
import { SIGNIN_EMAIL_COOKIE, normalizeSigninEmail } from '../../lib/signin-email.ts';
import { turnstileConfigured } from '../../lib/auth-throttle';
import { sessionClient } from '../../lib/supabase';
import { PasskeySignIn } from './passkey-button';
import { SignInSubmitButton } from './submit-button';
import { NextHash } from '../next-hash';

export const dynamic = 'force-dynamic';

export default async function SignIn({ searchParams }: { searchParams: Promise<{ status?: string; next?: string; email?: string; change?: string }> }) {
  const { status, next: requested, email: requestedEmail, change } = await searchParams;
  const next = safeNextPath(requested);
  const configured = studioAuthConfigured();
  if (configured && next !== '/') {
    const { data } = await (await sessionClient()).auth.getClaims();
    if (data?.claims?.aal === 'aal2') redirect(next);
  }
  const verify = status === 'sent' || status === 'code';
  const remembered = normalizeSigninEmail((await cookies()).get(SIGNIN_EMAIL_COOKIE.staff)?.value) ?? normalizeSignInEmail(requestedEmail);
  const changing = change === '1';
  const showVerify = verify && Boolean(remembered) && !changing;
  const turnstile = turnstileConfigured();
  const changeHref = `${signInPath(next)}${next === '/' ? '?' : '&'}change=1`;
  return <AuthShell>
    <p className="eyebrow">Private workspace</p>
    <h1>Studio sign-in</h1>
    {!configured ? <>
      <p>Connect the Studio Desk Supabase project to enable staff sign-in.</p>
      {sampleEnabled(process.env.NODE_ENV, process.env.STUDIO_DEMO_ENABLED, configured) && <Link className="button" href="/preview">View sample workspace</Link>}
    </> : <>
      <p>{verify ? 'If your account is registered, a code will arrive by email.' : 'Use a passkey, or request a sign-in code by email.'}</p>
      {status === 'denied' && <p role="alert" className="notice">This account does not have access to Studio Desk.</p>}
      {status === 'email' && <p role="alert" className="notice">Enter a valid studio email address.</p>}
      {status === 'code' && <p role="alert" className="notice">The sign-in code was invalid or expired.</p>}
      {status === 'unavailable' && <p role="alert" className="notice">Sign-in is temporarily unavailable. Try again in a moment.</p>}
      {status === 'ended' && <p role="alert" className="notice">That session was signed out. Sign in again to continue.</p>}
      {status === 'limited' && <p role="alert" className="notice">Too many attempts. Wait a few minutes and try again.</p>}
      {status === 'challenge' && <p role="alert" className="notice">The sign-in check did not pass. Try again.</p>}
      {!verify && <><PasskeySignIn next={next} /><p className="auth-divider"><span>or use an email code</span></p></>}
      <form className="stack" action={verify ? verifyCode : emailCode} key={showVerify ? 'verify' : verify ? 'verify-manual' : 'request'}>
        {next !== '/' && <input type="hidden" name="next" value={next} />}
        {showVerify && remembered ? <>
          <p>Code sent to <strong>{remembered}</strong></p>
          <input type="hidden" name="email" value={remembered} />
          <label>Email code<input name="token" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,10}" required autoFocus /></label>
        </> : <>
          <label>Studio email<input name="email" type="email" required maxLength={254} autoComplete="email" defaultValue={remembered ?? ''} /></label>
          {verify && <label>Email code<input name="token" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,10}" required /></label>}
        </>}
        <SignInSubmitButton idle={verify ? 'Verify email code' : 'Email me a code'} pending={verify ? 'Verifying…' : 'Sending…'} />
        {turnstile && <div className="cf-turnstile" data-sitekey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? ''} data-response-field-name="cf-turnstile-response" />}
      </form>
      {turnstile && <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js" strategy="afterInteractive" />}
      {showVerify && <Link className="text-link" href={changeHref}>Use a different email</Link>}
      {!showVerify && verify && <Link className="text-link" href={signInPath(next)}>Use a passkey or request a new code</Link>}
      <NextHash />
    </>}
  </AuthShell>;
}
