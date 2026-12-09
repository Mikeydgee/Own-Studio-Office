import Link from 'next/link';
import { emailCode, verifyCode } from '../auth-actions';
import { AuthShell } from '../shell';
import { sampleEnabled } from '../../lib/web-security';
import { studioAuthConfigured } from '../../lib/config';

export const dynamic = 'force-dynamic';

export default async function SignIn({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const { status } = await searchParams;
  const configured = studioAuthConfigured();
  const verify = status === 'sent' || status === 'code';
  return <AuthShell>
    <p className="eyebrow">Private workspace</p>
    <h1>Studio sign-in</h1>
    {!configured ? <>
      <p>Connect the Studio Desk Supabase project to enable staff sign-in.</p>
      {sampleEnabled(process.env.NODE_ENV, process.env.STUDIO_DEMO_ENABLED, configured) && <Link className="button" href="/preview">View sample workspace</Link>}
    </> : <>
      <p>{verify ? 'If your account is registered, a code will arrive by email.' : 'Use your studio email address to request a sign-in code.'}</p>
      {status === 'denied' && <p role="alert" className="notice">This account does not have access to Studio Desk.</p>}
      {status === 'email' && <p role="alert" className="notice">Enter a valid studio email address.</p>}
      {status === 'code' && <p role="alert" className="notice">The sign-in code was invalid or expired.</p>}
      <form className="stack" action={verify ? verifyCode : emailCode}>
        <label>Studio email<input name="email" type="email" required maxLength={254} autoComplete="email" /></label>
        {verify && <label>Email code<input name="token" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,10}" required /></label>}
        <button className="button">{verify ? 'Verify email code' : 'Email me a code'}</button>
      </form>
      {verify && <Link className="text-link" href="/sign-in">Request a new code</Link>}
    </>}
  </AuthShell>;
}
