import { ShieldAlert } from 'lucide-react';
import { describeSecurityEvent, type SecurityEventRow } from '../../lib/security-events';

const stamp = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London'
});

function when(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : stamp.format(date);
}

function detailLine(detail: Record<string, unknown>) {
  const parts: string[] = [];
  if (typeof detail.passkey_id === 'string') parts.push(`Passkey ${detail.passkey_id.slice(0, 8)}`);
  if (typeof detail.session === 'string') parts.push(`Session ${detail.session.slice(0, 8)}`);
  if (typeof detail.count === 'number') parts.push(`${detail.count} ended`);
  return parts.join(' · ');
}

export function SecurityEvents({ events, error }: { events: SecurityEventRow[]; error: boolean }) {
  return <section className="panel security-panel">
    <header className="webhook-heading">
      <div>
        <p className="eyebrow">Security activity</p>
        <h2>Recent account changes</h2>
        <p>Sign-outs, passkey changes and refused sessions for your account. Times are London time.</p>
      </div>
      <span className="status" data-status={error ? 'failed' : events.length ? 'done' : 'queued'}>
        {error ? 'Unavailable' : events.length ? `${events.length} recent` : 'Nothing yet'}
      </span>
    </header>
    {error && <p role="alert" className="notice">Security activity is unavailable. Apply migration <code>20261216100000_security_events.sql</code> and refresh.</p>}
    {!error && events.length === 0 && <p className="empty">No security changes are recorded for this account yet.</p>}
    {!error && events.length > 0 && <ul className="security-event-list">
      {events.map((event) => {
        const detail = detailLine(event.detail ?? {});
        return <li className="security-event-row" key={event.id}>
          <ShieldAlert size={15} aria-hidden />
          <div>
            <strong>{describeSecurityEvent(event)}</strong>
            <small>{when(event.created_at)}{detail ? ` · ${detail}` : ''}</small>
          </div>
        </li>;
      })}
    </ul>}
  </section>;
}
