import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { AuthShell } from '../auth-shell';
import { signOut } from '../auth-actions';
import { AuthenticatorForm } from './form';

export const dynamic = 'force-dynamic';

export default async function Mfa() {
  const { db, aal } = await requireMember(false);
  if (aal === 'aal2') redirect('/');
  const { data, error } = await db.auth.mfa.listFactors();
  return <AuthShell>
    <p className="eyebrow">Two-step verification</p>
    <h1>Authenticator</h1>
    {error ? <p role="alert" className="notice">Authenticator settings are unavailable. Try signing in again.</p>
      : <AuthenticatorForm existing={data?.totp[0]?.id} />}
    <form action={signOut}><button className="text-link">Sign out</button></form>
  </AuthShell>;
}
