import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireMember } from '../../../lib/access';
import { sessionDevice, sessionPlace, type AuthSessionRow, type PasskeyItem } from '../../../lib/auth-sessions';
import { accessNotices } from '../../../lib/owner-access';
import { systemClient } from '../../../lib/supabase';
import { Shell } from '../../shell';
import { removeMemberPasskey, revokeMemberSessions, setMemberEnabled } from '../../access-actions';

export const dynamic = 'force-dynamic';

interface MemberRow {
  user_id: string;
  role: string;
  enabled: boolean;
  session_count: number;
  last_active_at: string | null;
}

const stamp = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London'
});

function when(value: string | null | undefined) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : stamp.format(date);
}

export default async function AccessReviewPage({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  const { db, owner, uid, email } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const { notice } = await searchParams;
  const { data, error } = await db.rpc('studio_owner_member_list');
  const members = (Array.isArray(data) ? data : []) as MemberRow[];
  const details = await Promise.all(members.map(async (member) => {
    const [sessions, passkeys] = await Promise.all([
      db.rpc('studio_owner_member_sessions', { p_user: member.user_id }),
      systemClient().auth.admin.passkey.listPasskeys({ userId: member.user_id }).catch(() => ({ data: null, error: true }))
    ]);
    return {
      member,
      sessions: (sessions.data ?? []) as Omit<AuthSessionRow, 'is_current'>[],
      sessionsError: Boolean(sessions.error),
      passkeys: ((passkeys as { data?: PasskeyItem[] | null }).data ?? []) as PasskeyItem[],
      passkeysError: Boolean((passkeys as { error?: unknown }).error)
    };
  }));
  const message = notice ? accessNotices[notice] : undefined;

  return <Shell active="integrations" owner email={email}>
    <header className="page-heading">
      <div>
        <p className="eyebrow">Owner access review</p>
        <h1>Members and sessions<span className="period" aria-hidden="true" /></h1>
        <p>See who can sign in, where their sessions are open and which passkeys they hold. Disabling a member ends every session at once.</p>
      </div>
      <div className="access-member-actions">
        <Link className="text-link" href="/accounts">Open Account management</Link>
        <Link className="text-link" href="/integrations">Back to Integrations</Link>
      </div>
    </header>

    {message && <p role={message.error ? 'alert' : 'status'} className={message.error ? 'notice' : 'security-notice'}>{message.text}</p>}
    {error && <p role="alert" className="notice">Access review is unavailable. Apply migration <code>20261216120000_owner_access.sql</code> and refresh.</p>}
    {!error && members.length === 0 && <p className="empty">No studio members are recorded yet.</p>}

    {details.map(({ member, sessions, sessionsError, passkeys, passkeysError }) => {
      const self = member.user_id === uid;
      return <section className="panel security-panel access-member" key={member.user_id}>
        <header className="webhook-heading">
          <div>
            <p className="eyebrow">{member.role === 'owner' ? 'Owner' : 'Staff'}{self ? ' · you' : ''}</p>
            <h2>Member {member.user_id.slice(0, 8)}</h2>
            <p>{member.enabled ? 'Can sign in.' : 'Disabled. Cannot sign in.'} {member.session_count} active {member.session_count === 1 ? 'session' : 'sessions'}. Last active {when(member.last_active_at)}.</p>
          </div>
          <span className="status" data-status={member.enabled ? 'done' : 'failed'}>{member.enabled ? 'Enabled' : 'Disabled'}</span>
        </header>

        <div className="access-member-actions">
          {member.session_count > 0 && <details className="inline-confirm access-confirm">
            <summary className="button secondary">End all sessions</summary>
            <form action={revokeMemberSessions} className="inline-confirm-actions">
              <input type="hidden" name="member" value={member.user_id} />
              <span>End every session for this member. They will need to sign in again.</span>
              <button className="button">End all sessions</button>
            </form>
          </details>}
          {!self && <details className="inline-confirm access-confirm">
            <summary className="button secondary">{member.enabled ? 'Disable member' : 'Enable member'}</summary>
            <form action={setMemberEnabled} className="inline-confirm-actions">
              <input type="hidden" name="member" value={member.user_id} />
              <input type="hidden" name="enabled" value={member.enabled ? 'false' : 'true'} />
              <span>{member.enabled ? 'Disable this member and end all their sessions.' : 'Allow this member to sign in again.'}</span>
              <button className="button">{member.enabled ? 'Disable member' : 'Enable member'}</button>
            </form>
          </details>}
        </div>

        {sessionsError && <p role="alert" className="notice">Sessions for this member could not be read.</p>}
        {!sessionsError && sessions.length > 0 && <ul className="session-list">
          {sessions.map((session) => <li className="session-row" key={session.session_id}>
            <div className="session-main">
              <div className="session-title"><strong>{sessionDevice(session)}</strong></div>
              <p className="session-place">{sessionPlace(session)}</p>
              <small>Signed in {when(session.created_at)} · Last active {when(session.last_active_at)}</small>
            </div>
          </li>)}
        </ul>}

        <div className="access-passkeys">
          <h3>Passkeys</h3>
          {passkeysError && <p className="muted">Passkeys could not be read for this member.</p>}
          {!passkeysError && passkeys.length === 0 && <p className="muted">No passkeys saved.</p>}
          {!passkeysError && passkeys.length > 0 && <ul className="passkey-list">
            {passkeys.map((passkey) => <li className="passkey-row" key={passkey.id}>
              <div className="passkey-main">
                <strong>{passkey.friendly_name?.trim() || 'Passkey'}</strong>
                <small>Added {when(passkey.created_at)} · Last used {passkey.last_used_at ? when(passkey.last_used_at) : 'not yet'}</small>
              </div>
              <details className="inline-confirm access-confirm">
                <summary className="button secondary">Remove passkey</summary>
                <form action={removeMemberPasskey} className="inline-confirm-actions">
                  <input type="hidden" name="member" value={member.user_id} />
                  <input type="hidden" name="passkey" value={passkey.id} />
                  <span>Remove this passkey from the member’s account.</span>
                  <button className="button">Remove passkey</button>
                </form>
              </details>
            </li>)}
          </ul>}
        </div>
      </section>;
    })}
  </Shell>;
}
