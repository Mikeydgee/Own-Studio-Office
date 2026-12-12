import Link from 'next/link';
import { requireMember } from '../../lib/access';
import { BOOKING_KINDS, formatBookingDate, isBookingKind } from '../../lib/booking';
import { systemClient } from '../../lib/supabase';
import { Shell } from '../shell';
import { updateBooking } from './actions';

export const dynamic = 'force-dynamic';

const notices: Record<string, string> = {
  confirmed: 'Booking confirmed.',
  'confirmed-no-calendar': 'Booking confirmed. The calendar event was not created. Check the Google Calendar connection.',
  cancelled: 'Booking cancelled and the calendar event removed.',
  'cancelled-calendar': 'Booking cancelled. The calendar event could not be removed. Remove it in Google Calendar.',
  denied: 'Only the studio owner can confirm or cancel bookings.',
  invalid: 'That booking cannot be changed.',
  missing: 'That booking was not found.',
  failed: 'The booking could not be updated. Try again.'
};

interface BookingRow {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  kind: string;
  starts_at: string;
  notes: string | null;
  status: 'pending' | 'confirmed' | 'cancelled';
  calendar_event_id: string | null;
  task_id: string | null;
}

const statusTone = (status: BookingRow['status']) =>
  status === 'confirmed' ? 'done' : status === 'cancelled' ? 'failed' : 'attention';

export default async function BookingsPage({ searchParams }: {
  searchParams: Promise<{ notice?: string }>;
}) {
  const { owner } = await requireMember();
  const { notice } = await searchParams;
  const db = systemClient();
  const { data, error } = await db.from('studio_bookings')
    .select('id,name,email,phone,kind,starts_at,notes,status,calendar_event_id,task_id')
    .order('starts_at', { ascending: true }).limit(100);
  const rows = (data ?? []) as BookingRow[];

  return <Shell active="bookings" owner={owner}>
    <header className="page-heading">
      <div>
        <p className="eyebrow">Studio diary</p>
        <h1>Bookings<span className="period">.</span></h1>
        <p>Consultation and site-visit requests from the public booking page.</p>
      </div>
      <Link className="button secondary" href="/book">Open booking page</Link>
    </header>

    {notice && notices[notice] && <p className="notice" role={['confirmed', 'confirmed-no-calendar', 'cancelled'].includes(notice) ? 'status' : 'alert'}>{notices[notice]}</p>}
    {error && <p className="notice" role="alert">Bookings could not be loaded. Refresh to try again.</p>}

    <section className="panel">
      <div className="panel-heading">
        <div><p className="eyebrow">Requests</p><h2>{rows.length} in the diary</h2></div>
        <span className="status">{rows.filter((row) => row.status === 'pending').length} to confirm</span>
      </div>
      {rows.length ? <div className="project-card-body">
        <ul className="project-activity">
          {rows.map((row) => <li key={row.id}>
            <time dateTime={row.starts_at}>{formatBookingDate(row.starts_at)}</time>
            <p><strong>{row.name}</strong> · {isBookingKind(row.kind) ? BOOKING_KINDS[row.kind] : 'Visit'}
              {' '}<span className="status" data-status={statusTone(row.status)}>{row.status === 'pending' ? 'To confirm' : row.status === 'confirmed' ? 'Confirmed' : 'Cancelled'}</span></p>
            <p className="muted">{row.email}{row.phone ? ` · ${row.phone}` : ''}</p>
            {row.notes && <p className="prose">{row.notes}</p>}
            <p className="muted">
              {row.calendar_event_id ? 'Calendar event saved' : 'No calendar event yet'}
              {row.task_id && <> · <Link className="text-link" href={`/?task=${row.task_id}#review`}>Open the studio task</Link></>}
            </p>
            {owner && row.status !== 'cancelled' && <div className="project-buttons">
              {row.status === 'pending' && <form action={updateBooking}>
                <input type="hidden" name="booking" value={row.id} />
                <button className="button secondary" name="operation" value="confirm">Confirm</button>
              </form>}
              <form action={updateBooking}>
                <input type="hidden" name="booking" value={row.id} />
                <button className="button secondary" name="operation" value="cancel">Cancel</button>
              </form>
            </div>}
          </li>)}
        </ul>
      </div> : <p className="empty">No bookings yet. The public page is at <Link className="text-link" href="/book">/book</Link>.</p>}
    </section>
  </Shell>;
}
