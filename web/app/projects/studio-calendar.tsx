import { ArrowUpRight } from 'lucide-react';
import Link from 'next/link';
import type { CalendarAppointment } from '../../lib/google-calendar';
import { ukDate } from '../../lib/studio';

const dateAndTime = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London' });

export function StudioCalendar({ appointments, owner }: { appointments: CalendarAppointment[] | null; owner: boolean }) {
  return <section className="panel project-card" aria-labelledby="studio-calendar">
    <div className="panel-heading"><h2 id="studio-calendar">Studio calendar</h2>
      <a className="text-link" href="https://calendar.google.com/calendar/" target="_blank" rel="noreferrer">Open Google Calendar <ArrowUpRight size={14} aria-hidden /></a>
    </div>
    <div className="project-card-body">
      {appointments === null ? <p role="status">The studio calendar is unavailable. {owner && <Link className="text-link" href="/integrations">Check the connection</Link>}</p>
        : appointments.length ? <ul className="project-activity" aria-label="Upcoming appointments">
          {appointments.map(({ start, id, title, allDay }) => <li key={id}>
            <time dateTime={start}>{allDay ? `${ukDate.format(new Date(start))} · All day` : dateAndTime.format(new Date(start))}</time>
            <p>{title}</p>
          </li>)}
        </ul> : <p>No studio appointments in the next 30 days.</p>}
    </div>
  </section>;
}
