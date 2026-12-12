import { AuthShell } from '../shell';
import { workerConfigured } from '../../lib/config';
import { googleCalendarConfig } from '../../lib/google-calendar';
import { bookingBusy } from '../../lib/calendar-booking';
import { availableBookingSlots, bookingSlots, bookingWindow } from '../../lib/booking';
import { systemClient } from '../../lib/supabase';
import { BookingForm } from './booking-form';

export const dynamic = 'force-dynamic';

export default async function BookPage() {
  if (!workerConfigured()) {
    return <AuthShell>
      <p className="eyebrow">Own. Interior Design</p>
      <h1>Book a visit<span className="period">.</span></h1>
      <p className="prose">The booking diary is not available right now. Please email <a className="text-link" href="mailto:desk@ownsupport.co.uk">desk@ownsupport.co.uk</a>.</p>
    </AuthShell>;
  }

  const now = new Date();
  const slots = bookingSlots(now);
  const range = bookingWindow(slots);
  let available = slots;
  let calendarWarning = false;
  let diaryUnavailable = false;

  if (range) {
    const db = systemClient();
    const { data, error } = await db.from('studio_bookings')
      .select('starts_at')
      .in('status', ['pending', 'confirmed'])
      .gte('starts_at', range.start)
      .lte('starts_at', range.end);
    if (error) diaryUnavailable = true;
    const booked = ((data ?? []) as { starts_at: string }[]).map((row) => row.starts_at);
    const config = googleCalendarConfig();
    let busy: { start: string; end: string }[] = [];
    if (config) {
      try {
        busy = await bookingBusy(config, range.start, range.end);
      } catch {
        calendarWarning = true;
      }
    }
    available = availableBookingSlots(slots, booked, busy);
  }

  return <AuthShell>
    <p className="eyebrow">Own. Interior Design · Nottingham</p>
    <h1>Book a visit<span className="period">.</span></h1>
    <p className="prose">Choose a consultation or a site visit. The studio will confirm the time by email.</p>

    {diaryUnavailable ? <p className="notice" role="alert">The booking diary could not be read. Please email <a className="text-link" href="mailto:desk@ownsupport.co.uk">desk@ownsupport.co.uk</a>.</p>
      : available.length ? <>
        {calendarWarning && <p className="notice" role="status">The studio calendar could not be checked. The studio will confirm the time and check for clashes.</p>}
        <section className="panel">
          <div className="panel-heading"><div><p className="eyebrow">Request a time</p><h2>When would you like to meet?</h2></div></div>
          <div className="project-card-body">
            <BookingForm slots={available} />
          </div>
        </section>
      </> : <p className="notice" role="status">No times are open in the next two weeks. Please email <a className="text-link" href="mailto:desk@ownsupport.co.uk">desk@ownsupport.co.uk</a>.</p>}
  </AuthShell>;
}
