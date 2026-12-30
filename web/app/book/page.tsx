import { Suspense } from 'react';
import { AuthShell } from '../auth-shell';
import { workerConfigured } from '../../lib/config';
import {
  finishBookingAvailability, readBookingCalendar, readBookingDiary,
  type BookingCalendarRead, type BookingDiaryRead
} from '../../lib/booking-availability';
import { BOOKING_DAYS, bookingSlots, bookingWindow, type BookingSlot } from '../../lib/booking';
import { loadBookingClosures } from '../../lib/booking-closures';
import { systemClient } from '../../lib/supabase';
import { BookingForm } from './booking-form';

export const dynamic = 'force-dynamic';

const diaryNotice = <p className="prose">The booking diary is not available right now. Please email <a className="text-link" href="mailto:desk@ownsupport.co.uk">desk@ownsupport.co.uk</a>.</p>;

async function BookingOptions({ now, closures, diary, calendar }: {
  now: Date;
  closures: Promise<Awaited<ReturnType<typeof loadBookingClosures>>>;
  diary: Promise<BookingDiaryRead>;
  calendar: Promise<BookingCalendarRead>;
}) {
  const [closuresRead, diaryRead, calendarRead] = await Promise.all([closures, diary, calendar]);
  if (closuresRead.unavailable) {
    return <p className="notice" role="alert">The booking diary could not be read. Please email <a className="text-link" href="mailto:desk@ownsupport.co.uk">desk@ownsupport.co.uk</a>.</p>;
  }
  const openSlots: BookingSlot[] = bookingSlots(now, BOOKING_DAYS, closuresRead.dates);
  const availability = finishBookingAvailability(openSlots, diaryRead, calendarRead);
  const diaryUnavailable = availability.diary === 'unavailable';
  const calendarWarning = availability.calendar === 'unavailable';

  if (diaryUnavailable) {
    return <p className="notice" role="alert">The booking diary could not be read. Please email <a className="text-link" href="mailto:desk@ownsupport.co.uk">desk@ownsupport.co.uk</a>.</p>;
  }
  if (!availability.available.length) {
    return <p className="notice notice--quiet" role="status">No times are open in the next two weeks. Please email <a className="text-link" href="mailto:desk@ownsupport.co.uk">desk@ownsupport.co.uk</a>.</p>;
  }
  return <>
    {calendarWarning && <p className="notice notice--quiet" role="status">The studio calendar could not be checked. Treat the time as a request until the studio confirms it.</p>}
    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">Request a time</p><h2>When would you like to meet?</h2></div></div>
      <div className="project-card-body">
        <BookingForm slots={availability.available} />
      </div>
    </section>
  </>;
}

export default async function BookPage() {
  if (!workerConfigured()) {
    return <AuthShell layout="page">
      <p className="eyebrow">Own. Interior Design</p>
      <h1>Book a visit<span className="period" aria-hidden="true" /></h1>
      {diaryNotice}
    </AuthShell>;
  }

  // Start every independent read before the shell renders: closures, diary and
  // calendar overlap, and the form streams in when they settle. Closures only
  // filter the already-computed slot window, so they are not on the diary's
  // critical path.
  const now = new Date();
  const range = bookingWindow(bookingSlots(now, BOOKING_DAYS));
  const closures = loadBookingClosures(systemClient());
  const diary = readBookingDiary(range);
  const calendar = readBookingCalendar(range);

  return <AuthShell layout="page">
    <p className="eyebrow">Own. Interior Design · Nottingham</p>
    <h1>Book a visit<span className="period" aria-hidden="true" /></h1>
    <p className="prose">Choose a consultation or site visit to request a time. Wait for the studio to confirm it.</p>
    <Suspense fallback={
      <section className="panel" aria-busy="true" aria-label="Checking booking times">
        <div className="project-card-body"><p className="prose">Checking the diary…</p></div>
      </section>
    }>
      <BookingOptions now={now} closures={closures} diary={diary} calendar={calendar} />
    </Suspense>
  </AuthShell>;
}
