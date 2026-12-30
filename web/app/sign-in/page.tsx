import Link from 'next/link';
import Script from 'next/script';
import { cookies } from 'next/headers';
import { emailCode, verifyCode } from '../auth-actions';
import { AuthShell } from '../auth-shell';
import { sampleEnabled } from '../../lib/web-security';
import { studioAuthConfigured } from '../../lib/config';
import { SIGNIN_EMAIL_COOKIE, normalizeSigninEmail } from '../../lib/signin-email.ts';
import { turnstileConfigured } from '../../lib/auth-throttle';
import { PasskeySignIn } from './passkey-button';

export const dynamic = 'force-dynamic';

export default async function SignIn({ searchParams }: { searchParams: Promise<{ status?: string; change?: string }> }) {
  const { status, change } = await searchParams;
  const configured = studioAuthConfigured();
  const verify = status === 'sent' || status === 'code';
  const remembered = normalizeSigninEmail((await cookies()).get(SIGNIN_EMAIL_COOKIE.staff)?.value);
  const changing = change === '1';
  const showVerify = verify && Boolean(remembered) && !changing;
  const turnstile = turnstileConfigured();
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
      {status === 'ended' && <p role="alert" className="notice">That session was signed out. Sign in again to continue.</p>}
      {status === 'limited' && <p role="alert" className="notice">Too many attempts. Wait a few minutes and try again.</p>}
      {status === 'challenge' && <p role="alert" className="notice">The sign-in check did not pass. Try again.</p>}
      {!verify && <><PasskeySignIn /><p className="auth-divider"><span>or use an email code</span></p></>}
      <form className="stack" action={verify ? verifyCode : emailCode} key={showVerify ? 'verify' : verify ? 'verify-manual' : 'request'}>
        {showVerify && remembered ? <>
          <p>Code sent to <strong>{remembered}</strong></p>
          <input type="hidden" name="email" value={remembered} />
          <label>Email code<input name="token" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,10}" required autoFocus /></label>
        </> : <>
          <label>Studio email<input name="email" type="email" required maxLength={254} autoComplete="email" defaultValue={remembered ?? ''} /></label>
          {verify && <label>Email code<input name="token" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,10}" required /></label>}
        </>}
        <button className="button">{showVerify ? 'Verify email code' : 'Email me a code'}</button>
        {turnstile && <div className="cf-turnstile" data-sitekey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? ''} data-response-field-name="cf-turnstile-response" />}
      </form>
      {turnstile && <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js" strategy="afterInteractive" />}
      {showVerify && <Link className="text-link" href="/sign-in?change=1">Use a different email</Link>}
      {!showVerify && verify && <Link className="text-link" href="/sign-in">Use a passkey or request a new code</Link>}
    </>}
  </AuthShell>;
}
