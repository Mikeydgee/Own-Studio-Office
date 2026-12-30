import { AuthShell } from '../shell';
import { workerConfigured } from '../../lib/config';
import { bookingAvailability } from '../../lib/booking-availability';
import { BOOKING_DAYS, bookingSlots } from '../../lib/booking';
import { loadBookingClosures } from '../../lib/booking-closures';
import { systemClient } from '../../lib/supabase';
import { BookingForm } from './booking-form';

export const dynamic = 'force-dynamic';

export default async function BookPage() {
  if (!workerConfigured()) {
    return <AuthShell layout="page">
      <p className="eyebrow">Own. Interior Design</p>
      <h1>Book a visit<span className="period" aria-hidden="true" /></h1>
      <p className="prose">The booking diary is not available right now. Please email <a className="text-link" href="mailto:desk@ownsupport.co.uk">desk@ownsupport.co.uk</a>.</p>
    </AuthShell>;
  }

  const closures = await loadBookingClosures(systemClient());
  if (closures.unavailable) {
    return <AuthShell layout="page">
      <p className="eyebrow">Own. Interior Design</p>
      <h1>Book a visit<span className="period" aria-hidden="true" /></h1>
      <p className="prose">The booking diary is not available right now. Please email <a className="text-link" href="mailto:desk@ownsupport.co.uk">desk@ownsupport.co.uk</a>.</p>
    </AuthShell>;
  }
  const availability = await bookingAvailability(bookingSlots(new Date(), BOOKING_DAYS, closures.dates));
  const diaryUnavailable = availability.diary === 'unavailable';
  const calendarWarning = availability.calendar === 'unavailable';

  return <AuthShell layout="page">
    <p className="eyebrow">Own. Interior Design · Nottingham</p>
    <h1>Book a visit<span className="period" aria-hidden="true" /></h1>
    <p className="prose">Choose a consultation or site visit to request a time. Wait for the studio to confirm it.</p>

    {diaryUnavailable ? <p className="notice" role="alert">The booking diary could not be read. Please email <a className="text-link" href="mailto:desk@ownsupport.co.uk">desk@ownsupport.co.uk</a>.</p>
      : availability.available.length ? <>
        {calendarWarning && <p className="notice notice--quiet" role="status">The studio calendar could not be checked. Treat the time as a request until the studio confirms it.</p>}
        <section className="panel">
          <div className="panel-heading"><div><p className="eyebrow">Request a time</p><h2>When would you like to meet?</h2></div></div>
          <div className="project-card-body">
            <BookingForm slots={availability.available} />
          </div>
        </section>
      </> : <p className="notice notice--quiet" role="status">No times are open in the next two weeks. Please email <a className="text-link" href="mailto:desk@ownsupport.co.uk">desk@ownsupport.co.uk</a>.</p>}
  </AuthShell>;
}
