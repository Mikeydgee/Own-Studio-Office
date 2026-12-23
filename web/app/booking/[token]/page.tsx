import Link from 'next/link';
import {
  BOOKING_DAYS, BOOKING_KINDS, availableBookingSlots, bookingSlots, bookingWindow, clientCancelNotice,
  formatBookingDate, isBookingKind, type ClientBooking
} from '../../../lib/booking';
import { loadBookingClosures } from '../../../lib/booking-closures';
import { verifyBookingToken } from '../../../lib/booking-token';
import { systemClient } from '../../../lib/supabase';
import { AuthShell } from '../../auth-shell';
import { ConfirmSubmit } from '../../confirm-submit';
import { cancelClientBooking, requestClientReschedule } from './actions';

export const dynamic = 'force-dynamic';

function InvalidLink({ unavailable = false }: { unavailable?: boolean }) {
  return <AuthShell>
    <p className="eyebrow">Own. Interior Design</p>
    <h1>{unavailable ? 'Not available' : 'This link is not valid'}<span className="period">.</span></h1>
    {unavailable
      ? <p className="prose">The booking could not be loaded right now. Please try again in a moment.</p>
      : <p className="prose">The link may have expired, or the booking may have been cancelled. Email <a className="text-link" href="mailto:desk@ownsupport.co.uk">desk@ownsupport.co.uk</a> and the studio will help.</p>}
    <Link className="button secondary" href="/book">Book a visit</Link>
  </AuthShell>;
}

const rescheduleNotices: Record<string, string> = {
  'reschedule-requested': 'Your request is with the studio. They will confirm the new time.',
  'reschedule-exists': 'You already asked to move this booking. Email the studio if you need another time.',
  'same-slot': 'That is the time you already have.',
  'invalid-slot': 'Choose one of the offered times.',
  failed: 'The change could not be saved. Please try again.'
};

export default async function BookingManagePage({ params, searchParams }: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ notice?: string; calendar?: string; email?: string }>;
}) {
  const { token } = await params;
  const { notice, calendar, email } = await searchParams;
  const raw = verifyBookingToken(token);
  if (!raw) return <InvalidLink />;

  const db = systemClient();
  const { data, error } = await db.rpc('studio_booking_manage_view', { p_token: raw });
  if (error) return <InvalidLink unavailable />;
  const booking = (data as ClientBooking[] | null)?.[0];
  if (!booking) return <InvalidLink />;

  const label = isBookingKind(booking.kind) ? BOOKING_KINDS[booking.kind] : 'Visit';
  const when = formatBookingDate(booking.starts_at);
  const requested = booking.requested_starts_at && booking.reschedule_status === 'requested'
    ? formatBookingDate(booking.requested_starts_at) : null;
  const accepted = booking.reschedule_status === 'accepted';
  const declined = booking.reschedule_status === 'declined';

  if (booking.status === 'cancelled') {
    const cancellation = notice === 'cancelled'
      ? clientCancelNotice(calendar, email)
      : null;
    return <AuthShell>
      <p className="eyebrow">Your booking</p>
      <h1>This booking is cancelled<span className="period">.</span></h1>
      <p className="prose">{booking.name}, your {label.toLowerCase()} on {when} (Europe/London) is cancelled.</p>
      {cancellation && <p className="notice" role={cancellation.tone}>{cancellation.text}</p>}
      {notice === 'already-cancelled' && <p className="notice" role="status">
        This booking was already cancelled. No second cancellation email was sent.
      </p>}
      <p className="prose">If you would like another time, book a new visit or email <a className="text-link" href="mailto:desk@ownsupport.co.uk">desk@ownsupport.co.uk</a>.</p>
      <Link className="button secondary" href="/book">Book another time</Link>
    </AuthShell>;
  }

  const currentStart = Date.parse(booking.starts_at);
  const closures = await loadBookingClosures(db);
  const openSlots = bookingSlots(new Date(), BOOKING_DAYS, closures.dates)
    .filter((slot) => Date.parse(slot.start) !== currentStart);
  let available = openSlots;
  let slotsUnavailable = closures.unavailable;
  const range = slotsUnavailable ? null : bookingWindow(openSlots);
  if (range) {
    const { data: rows, error: slotError } = await db.from('studio_bookings')
      .select('starts_at').in('status', ['pending', 'confirmed'])
      .gte('starts_at', range.start).lte('starts_at', range.end);
    if (slotError) slotsUnavailable = true;
    const booked = ((rows ?? []) as { starts_at: string }[]).map((row) => row.starts_at);
    available = availableBookingSlots(openSlots, booked, []);
  }

  const requestNotice = notice ? rescheduleNotices[notice] : null;
  const statusLabel = booking.status === 'confirmed' ? 'Confirmed' : 'Waiting for the studio';

  return <AuthShell>
    <p className="eyebrow">Your booking</p>
    <h1>Hello {booking.name}<span className="period">.</span></h1>
    <p className="prose"><strong>{when}</strong> · Europe/London<br />{label}</p>
    <p><span className="status" data-status={booking.status === 'confirmed' ? 'done' : 'attention'}>{statusLabel}</span></p>

    {requestNotice && <p className="notice" role={notice === 'reschedule-requested' ? 'status' : 'alert'}>{requestNotice}</p>}
    {accepted && <p className="notice" role="status">
      The studio moved this booking to the time above.
    </p>}
    {declined && <p className="notice" role="alert">
      We could not move your booking. Your original time is still booked. You can request another time below.
    </p>}
    {requested && <p className="notice" role="status">
      You asked to move this booking to <strong>{requested}</strong>. The studio will confirm the new time.
    </p>}
    {slotsUnavailable && <p className="notice" role="status">
      The diary could not be checked just now. The studio will check the requested time.
    </p>}

    <section className="panel" style={{ marginTop: 24 }}>
      <div className="panel-heading">
        <div><p className="eyebrow">Change of plan</p><h2>Cancel this booking</h2></div>
      </div>
      <div className="project-card-body stack">
        <p className="muted">This cannot be undone. The studio will be told.</p>
        <form action={cancelClientBooking}>
          <input type="hidden" name="token" value={token} />
          <ConfirmSubmit
            label="Cancel booking"
            question={`Cancel your ${label.toLowerCase()} on ${when}? This cannot be undone.`}
            confirmLabel="Yes, cancel booking"
            keepLabel="Keep booking"
            className="button secondary"
          />
        </form>
      </div>
    </section>

    {!requested && <section className="panel" style={{ marginTop: 18 }}>
      <div className="panel-heading">
        <div><p className="eyebrow">Another time</p><h2>Request a new time</h2></div>
      </div>
      <div className="project-card-body">
        {available.length ? <form action={requestClientReschedule} className="stack">
          <input type="hidden" name="token" value={token} />
          <label>Preferred time<select name="slot" required defaultValue="">
            <option value="" disabled>Choose a time</option>
            {available.map((slot) => <option value={slot.start} key={slot.start}>{slot.label}</option>)}
          </select></label>
          <p className="muted">The studio will confirm the new time. Your current time stays booked until then.</p>
          <button className="button secondary">Request change</button>
        </form> : <p className="muted">No other standard times are open in the next two weeks. Email <a className="text-link" href="mailto:desk@ownsupport.co.uk">desk@ownsupport.co.uk</a>.</p>}
      </div>
    </section>}

    <p className="muted" style={{ marginTop: 22, fontSize: 12 }}>
      This link is personal. Do not share it. If you need help, email <a className="text-link" href="mailto:desk@ownsupport.co.uk">desk@ownsupport.co.uk</a>.
    </p>
  </AuthShell>;
}
