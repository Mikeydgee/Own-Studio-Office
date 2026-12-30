import { ArrowUpRight, CalendarDays } from 'lucide-react';
import { googleCalendarConfig } from '../../lib/google-calendar';
import type { SettingsStatus } from '../../lib/vercel-integration-settings';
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

export function CalendarConnection({ settings, uid, notice }: { settings?: SettingsStatus; uid: string; notice?: string }) {
  const canConnect = googleCalendarConfig()?.owner === uid;
  return <section className="panel integration">
    <div className="integration-head"><CalendarDays size={21} strokeWidth={1.6} aria-hidden /></div>
    <h2>Google Calendar</h2>
    <p>Share upcoming dates from one dedicated studio calendar with Desk staff.</p>
    {canConnect && <div className="provider-connection project-buttons">
      <form action={connectCalendar}><button className="button secondary">Log in with Google</button></form>
      <form action={checkCalendar}><button className="button secondary">Check calendar access</button></form>
      <form action={revokeCalendar}><button className="button secondary">Disconnect Google</button></form>
    </div>}
    {notice && Object.hasOwn(notices, notice) && <p className="notice" role={['returned', 'connected', 'revoked'].includes(notice) ? 'status' : 'alert'}>
      {notices[notice as keyof typeof notices]}
    </p>}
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
