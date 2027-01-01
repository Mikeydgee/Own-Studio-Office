import Link from 'next/link';
import { ShieldCheck } from 'lucide-react';
import { SectionTabs } from '../daybook/SectionTabs';
import { requireMember } from '../../lib/access';
import { sessionDevice, sessionPlace, groupSessionsByRecency, type AuthSessionRow, type PasskeyItem } from '../../lib/auth-sessions';
import { listSecurityEvents } from '../../lib/security-events';
import { recordSecurityFailure } from '../../lib/security-alerts';
import { Shell } from '../shell';
import { revokeSession } from '../security-actions';
import { BulkRevoke } from './bulk-revoke';
import { SecurityEvents } from './events';
import { Passkeys } from './passkeys';

export const dynamic = 'force-dynamic';

const stamp = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London'
});

function when(value: string | null | undefined) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : stamp.format(date);
}

const notices: Record<string, { text: string; error?: boolean }> = {
  revoked: { text: 'That session is signed out. Its next request will ask for a new sign-in.' },
  'revoked-others': { text: 'The other sessions are signed out. This window stays signed in.' },
  none: { text: 'There were no other sessions to sign out.' },
  current: { text: 'You cannot sign out this window from here. Use Sign out in the menu instead.' },
  missing: { text: 'That session was already closed or does not belong to your account.', error: true },
  unavailable: { text: 'Sessions could not be changed. Apply the latest Desk migration and try again.', error: true }
};

export default async function SecurityPage({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  const { db, owner, email } = await requireMember();
  const { notice } = await searchParams;
  const [sessionsResult, passkeysResult, eventsResult] = await Promise.all([
    db.rpc('studio_auth_session_list'),
    db.auth.passkey.list(),
    listSecurityEvents(db, 20)
  ]);
  if (sessionsResult.error) await recordSecurityFailure('session', 'list', sessionsResult.error);
  if (passkeysResult.error) await recordSecurityFailure('passkey', 'list', passkeysResult.error);
  const sessions = [...((sessionsResult.data ?? []) as AuthSessionRow[])]
    .sort((first, second) => Number(Boolean(second.is_current)) - Number(Boolean(first.is_current)));
  const groups = groupSessionsByRecency(sessions);
  const passkeys = (passkeysResult.data ?? []) as PasskeyItem[];
  const passkeyError = passkeysResult.error
    ? String((passkeysResult.error as { code?: string }).code ?? 'load_failed') : null;
  const message = notice ? notices[notice] : undefined;
  const otherCount = sessions.filter((session) => !session.is_current).length;
  return <Shell active="security" owner={owner} email={email}>
    <header className="page-heading">
      <div>
        <p className="eyebrow">Account security</p>
        <h1>Sign-in and devices<span className="period" aria-hidden="true" /></h1>
        <p>Review where your account is signed in. End any session you do not recognise. This window stays signed in.</p>
      </div>
      <Link className="text-link" href="/accounts">Account management</Link>
    </header>
    <SectionTabs section="studio" active="security" owner={owner} />

    {message && <p role={message.error ? 'alert' : 'status'} className={message.error ? 'notice' : 'security-notice'}>{message.text}</p>}

    <section className="panel security-panel">
      <header className="webhook-heading">
        <div>
          <p className="eyebrow">Active sessions</p>
          <h2>Where your account is signed in</h2>
          <p>Each row is one signed-in browser or device. Location comes from the network that last used the session. It can be approximate.</p>
        </div>
        <span className="status" data-status={sessionsResult.error ? 'failed' : sessions.length ? 'done' : 'queued'}>
          {sessionsResult.error ? 'Unavailable' : `${sessions.length} active`}
        </span>
      </header>

      {sessionsResult.error && <p role="alert" className="notice">Sessions are unavailable. Apply migration <code>20261215220000_auth_sessions.sql</code> and refresh.</p>}
      {!sessionsResult.error && sessions.length === 0 && <p className="empty">No other session is open. If this list is empty while you are signed in, refresh once.</p>}
      {!sessionsResult.error && sessions.length > 0 && groups.map((group) => <section className="session-group" key={group.key} aria-label={`${group.label} sessions`}>
        <h3 className="session-group-title">{group.label}</h3>
        <ul className="session-list">
          {group.sessions.map((session) => {
            const current = Boolean(session.is_current);
            return <li className="session-row" key={session.session_id}>
              <div className="session-main">
                <div className="session-title">
                  <strong>{sessionDevice(session)}</strong>
                  {current && <span className="session-current">This window</span>}
                  {session.aal === 'aal2' && <span className="session-badge">Two-step verified</span>}
                </div>
                <p className="session-place">{sessionPlace(session)}</p>
                <small>Signed in {when(session.created_at)} · Last active {when(session.last_active_at)}</small>
                {session.ip && <small className="muted">Reported IP address {session.ip}</small>}
                {session.user_agent && <details className="session-agent">
                  <summary>Device details (reported by browser)</summary>
                  <code>{session.user_agent}</code>
                </details>}
              </div>
              {!current && <form action={revokeSession} className="session-action">
                <input type="hidden" name="session" value={session.session_id} />
                <button className="button secondary">Sign out this session</button>
              </form>}
            </li>;
          })}
        </ul>
      </section>)}
      {!sessionsResult.error && otherCount > 0 && <div className="session-bulk">
        <BulkRevoke disabled={otherCount === 0} />
      </div>}
      <p className="security-foot"><ShieldCheck size={15} aria-hidden /> A signed-out session cannot make another request, even before its access token would have expired.</p>
    </section>

    <Passkeys initial={passkeys} error={passkeyError} owner={owner} />
    <SecurityEvents events={eventsResult.events} error={eventsResult.error} />
  </Shell>;
}
