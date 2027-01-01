import Link from 'next/link';
import Script from 'next/script';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { normalizeSignInEmail } from '../../../lib/auth-next';
import { turnstileConfigured } from '../../../lib/auth-throttle';
import { clientViewerEnabled, clientViewerOtpEnabled, safeClientPath } from '../../../lib/client-viewer';
import { studioAuthConfigured } from '../../../lib/config';
import { AuthShell } from '../../auth-shell';
import { SIGNIN_EMAIL_COOKIE, normalizeSigninEmail } from '../../../lib/signin-email.ts';
import { SignInSubmitButton } from '../../sign-in/submit-button';
import { requestClientCode, verifyClientCode } from './actions';

export const dynamic = 'force-dynamic';

export default async function ClientSignIn({ searchParams }: {
  searchParams: Promise<{ next?: string; status?: string; email?: string; change?: string }>;
}) {
  if (!clientViewerEnabled()) notFound();
  const { next, status, email: requestedEmail, change } = await searchParams;
  const safeNext = safeClientPath(next);
  const email = normalizeSignInEmail(requestedEmail);
  const verify = status === 'sent' || status === 'invalid';
  const remembered = normalizeSigninEmail((await cookies()).get(SIGNIN_EMAIL_COOKIE.client)?.value);
  const showVerify = verify && Boolean(remembered) && change !== '1';
  const enabled = clientViewerOtpEnabled() && studioAuthConfigured();
  const turnstile = turnstileConfigured();
  return <AuthShell>
    <p className="eyebrow">Own. Interior Design</p>
    <h1>Client sign-in</h1>
    <p>Use the email address the studio registered for your project. You do not need a password.</p>
    {!enabled ? <p className="notice">Email sign-in is not available here yet.</p> : <>
      {status === 'sent' && <p role="status">If the studio has given this address access, you’ll receive a code.</p>}
      {status === 'invalid' && <p className="notice" role="alert">That email and code could not be verified.</p>}
      {status === 'email' && <p className="notice" role="alert">Enter a valid email address.</p>}
      {status === 'unavailable' && <p className="notice" role="alert">Sign-in is temporarily unavailable. Try again later.</p>}
      <form className="stack" action={verify ? verifyClientCode : requestClientCode} key={showVerify ? 'verify' : verify ? 'verify-manual' : 'request'}>
        <input type="hidden" name="next" value={safeNext} />
        {showVerify && remembered ? <>
          <p>Code sent to <strong>{remembered}</strong></p>
          <input type="hidden" name="email" value={remembered} />
          <label>Access code <input name="code" required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,10}" autoFocus /></label>
        </> : <>
          <label>Email <input name="email" type="email" required autoComplete="email" maxLength={254} defaultValue={remembered ?? email ?? ''} /></label>
          {verify && <label>Access code <input name="code" required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,10}" /></label>}
        </>}
        {turnstile && <div className="cf-turnstile" data-sitekey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? ''} />}
        <SignInSubmitButton idle={verify ? 'Verify code' : 'Email me a code'} pending={verify ? 'Verifying…' : 'Sending…'} />
      </form>
      {turnstile && <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js" strategy="afterInteractive" />}
      {showVerify && <Link className="text-link" href={`/client/sign-in?${new URLSearchParams({ next: safeNext, change: '1' })}`}>Use a different email</Link>}
      {!showVerify && verify && <Link className="text-link" href={`/client/sign-in?${new URLSearchParams({ next: safeNext })}`}>Use another email or request a new code</Link>}
    </>}
  </AuthShell>;
}
