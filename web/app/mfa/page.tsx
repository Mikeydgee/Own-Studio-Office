import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { safeNextPath } from '../../lib/auth-next';
import { AuthShell } from '../auth-shell';
import { signOut } from '../auth-actions';
import { AuthenticatorForm } from './form';
import { NextHash } from '../next-hash';

export const dynamic = 'force-dynamic';

export default async function Mfa({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next: requested } = await searchParams;
  const next = safeNextPath(requested);
  const { db, aal } = await requireMember(false);
  if (aal === 'aal2') redirect(next);
  const { data, error } = await db.auth.mfa.listFactors();
  return <AuthShell>
    <p className="eyebrow">Two-step verification</p>
    <h1>Authenticator</h1>
    {error ? <p role="alert" className="notice">Authenticator settings are unavailable. Try signing in again.</p>
      : <AuthenticatorForm existing={data?.totp[0]?.id} next={next} />}
    <NextHash />
    <form action={signOut}>
      {next !== '/' && <input type="hidden" name="next" value={next} />}
      <button className="text-link">Sign out</button>
    </form>
  </AuthShell>;
}
