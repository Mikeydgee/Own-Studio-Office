import Link from 'next/link';
import { ArrowUpRight, CalendarDays } from 'lucide-react';
import { googleCalendarConfig } from '../../lib/google-calendar';
import type { SettingsStatus } from '../../lib/vercel-integration-settings';
import type { IntegrationCard } from '../../lib/integrations-view';
import { checkCalendar, connectCalendar, revokeCalendar } from './calendar-actions';
import { SettingsFields } from './settings-fields';

const notices = {
  returned: 'Check the connection to confirm the Desk can read studio dates and check availability.',
  connected: 'The Desk can read studio dates and check availability. View upcoming dates on Projects.',
  revoked: 'The Vercel Connect grant was removed.',
  'revoke-failed': 'Vercel could not remove the grant. You can also remove access from your Google account.',
  setup: 'Deploy the connector settings and use the designated Desk owner account.',
  'availability-unavailable': 'The Desk can read studio dates but cannot check availability. Enable the calendar.events.freebusy scope in Vercel Connect and reconnect Google.',
  unavailable: 'The calendar could not be read. Check the connector’s project access, the calendar ID and ownership, then try again.'
};

export function CalendarConnection({ settings, uid, notice, card }: { settings?: SettingsStatus; uid: string; notice?: string; card?: IntegrationCard }) {
  const config = googleCalendarConfig();
  const canConnect = config?.owner === uid;
  const configured = Boolean(config);
  const status = card?.status ?? (configured ? 'connected' : 'needs-owner');
  const tone = status === 'connected' ? 'done' : status === 'unavailable' ? 'failed' : 'attention';
  const label = status === 'connected' ? 'Connected' : status === 'unavailable' ? 'Unavailable' : status === 'waiting-deploy' ? 'Waiting for deploy' : 'Setup required';
  const nextStep = card?.nextStep ?? (configured
    ? 'Use Check calendar access after a scope change, or log in again to grant the new scope.'
    : 'Set STUDIO_GOOGLE_CALENDAR_CONNECTOR, STUDIO_GOOGLE_CALENDAR_OWNER and STUDIO_GOOGLE_CALENDAR_ID in Vercel, deploy, then log in with Google.');
  return <section className="panel integration ix-card" id="card-calendar" aria-labelledby="calendar-title">
    <div className="integration-head"><CalendarDays size={21} strokeWidth={1.6} aria-hidden />
      <span className="status" data-status={tone}>{label}</span></div>
    <h2 id="calendar-title">Google Calendar</h2>
    <p>Share upcoming dates from one dedicated studio calendar with Desk staff, and check availability for bookings.</p>
    <p className="ix-next"><strong>Next step:</strong> {nextStep}</p>
    {status !== 'connected' && <p className="ix-missing">Needs: <code>STUDIO_GOOGLE_CALENDAR_CONNECTOR</code>, <code>STUDIO_GOOGLE_CALENDAR_OWNER</code>, <code>STUDIO_GOOGLE_CALENDAR_ID</code>.</p>}
    {canConnect && <div className="provider-connection project-buttons">
      <form action={connectCalendar}><button className="button secondary">Log in with Google</button></form>
      <form action={checkCalendar}><button className="button secondary">Check calendar access</button></form>
    </div>}
    {notice && Object.hasOwn(notices, notice) && <p className={['returned', 'connected', 'revoked'].includes(notice) ? 'security-notice' : 'notice'} role={['returned', 'connected', 'revoked'].includes(notice) ? 'status' : 'alert'}>
      {notices[notice as keyof typeof notices]}
    </p>}
    {canConnect && <details className="integration-settings ix-disconnect">
      <summary>Disconnect Google Calendar</summary>
      <form action={revokeCalendar} className="stack">
        <p>This removes the Vercel Connect grant. Bookings and Projects stop reading the calendar until you connect Google again. No client email is sent.</p>
        <button className="button secondary">Disconnect Google</button>
      </form>
    </details>}
    <p className="ix-links">
      <Link className="text-link" href="/bookings">Open Bookings</Link>
      <Link className="text-link" href="/projects">Open Projects</Link>
    </p>
    <details className="integration-settings">
      <summary>Google Calendar setup</summary>
      <p>Create a Google connector in Vercel Connect and link it to the Desk project’s Production environment. In Google Calendar, copy the Calendar ID from the settings of a separate studio calendar you own.</p>
      <p>Enable <code>calendar.events.owned.readonly</code> for studio dates and <code>calendar.events.freebusy</code> for availability. Booking event changes also need <code>calendar.events.owned</code>. Reconnect Google after changing the scopes.</p>
      <p>Your Desk owner user ID <code className="provider-callback">{uid}</code></p>
      <p><a className="text-link" href="https://vercel.com/connect/google" target="_blank" rel="noreferrer">Google connector setup <ArrowUpRight size={13} aria-hidden /></a></p>
      <SettingsFields group="googleCalendar" settings={settings} title="Enter calendar settings" />
    </details>
  </section>;
}
