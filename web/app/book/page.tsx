import { Suspense } from 'react';
import Link from 'next/link';
import { AuthShell } from '../auth-shell';
import { workerConfigured } from '../../lib/config';
import {
  finishBookingAvailability, readBookingCalendar, readBookingDiary,
  type BookingCalendarRead, type BookingDiaryRead
} from '../../lib/booking-availability';
import { BOOKING_DAYS, bookingSlots, bookingWindow, type BookingSlot } from '../../lib/booking';
import { loadBookingClosures } from '../../lib/booking-closures';
import { bookingSourceFieldsFromSearch } from '../../lib/booking-source';
import { createTiming } from '../../lib/server-timing';
import { systemClient } from '../../lib/supabase';
import { BookingForm } from './booking-form';

export const dynamic = 'force-dynamic';

const diaryNotice = <p className="prose">The booking diary is not available right now. Please email <a className="text-link" href="mailto:desk@ownsupport.co.uk">desk@ownsupport.co.uk</a>.</p>;

const visitDetails = [
  ['Visit length', 'A consultation is a focused conversation about your space; a site visit takes in the property. The studio agrees the time needed when it confirms your appointment.'],
  ['Fee basis', 'Your consultation fee or site-visit quote is confirmed in writing before the visit. Requesting a time here does not charge you.'],
  ['Format and location', 'The studio confirms whether your visit is online or in person, and the Nottingham location or property address, when it confirms your time.'],
  ['Response time', 'The studio replies within 2 working days. Your appointment is only booked once the studio confirms it by email.']
];

function VisitDetails() {
  return <section className="panel" aria-labelledby="visit-details-title">
    <div className="panel-heading"><div><p className="eyebrow">Before you request</p><h2 id="visit-details-title">What to expect from a visit</h2></div></div>
    <div className="project-card-body">
      <dl className="project-facts">
        {visitDetails.map(([label, detail]) => <div key={label}><dt>{label}</dt><dd>{detail}</dd></div>)}
      </dl>
      <p className="muted">Questions first? Read <Link className="text-link" href="/answers">answers to common questions</Link> or see the <Link className="text-link" href="/privacy">privacy notice</Link>.</p>
    </div>
  </section>;
}

async function BookingOptions({ now, closures, diary, calendar, source, timing }: {
  now: Date;
  closures: Promise<Awaited<ReturnType<typeof loadBookingClosures>>>;
  diary: Promise<BookingDiaryRead>;
  calendar: Promise<BookingCalendarRead>;
  source: ReturnType<typeof bookingSourceFieldsFromSearch>;
  timing: ReturnType<typeof createTiming>;
}) {
  const [closuresRead, diaryRead, calendarRead] = await Promise.all([closures, diary, calendar]);
  timing.end('dependencies');
  if (closuresRead.unavailable) {
    timing.end('request');
    console.info(`[server-timing] /book ${timing.header()}`);
    return <p className="notice" role="alert">The booking diary could not be read. Please email <a className="text-link" href="mailto:desk@ownsupport.co.uk">desk@ownsupport.co.uk</a>.</p>;
  }
  const openSlots: BookingSlot[] = bookingSlots(now, BOOKING_DAYS, closuresRead.dates);
  const availability = finishBookingAvailability(openSlots, diaryRead, calendarRead);
  timing.end('availability');
  timing.end('request');
  // App Router pages cannot set response headers, so the Server-Timing value is
  // written to the function log for the same phase breakdown.
  console.info(`[server-timing] /book ${timing.header()}`);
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
        <BookingForm slots={availability.available} source={source} />
      </div>
    </section>
  </>;
}

export default async function BookPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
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
  const params = await searchParams;
  const source = bookingSourceFieldsFromSearch(params);
  const now = new Date();
  const range = bookingWindow(bookingSlots(now, BOOKING_DAYS));
  const timing = createTiming();
  timing.start('request');
  timing.start('closures');
  const closures = loadBookingClosures(systemClient());
  void closures.finally(() => timing.end('closures')).catch(() => undefined);
  timing.start('diary');
  const diary = readBookingDiary(range);
  void diary.finally(() => timing.end('diary')).catch(() => undefined);
  timing.start('calendar');
  const calendar = readBookingCalendar(range);
  void calendar.finally(() => timing.end('calendar')).catch(() => undefined);

  return <AuthShell layout="page">
    <p className="eyebrow">Own. Interior Design · Nottingham</p>
    <h1>Book a visit<span className="period" aria-hidden="true" /></h1>
    <p className="prose">Choose a consultation or site visit to request a time. Wait for the studio to confirm it.</p>
    <VisitDetails />
    <Suspense fallback={
      <section className="panel" aria-busy="true" aria-label="Checking booking times">
        <div className="project-card-body"><p className="prose">Checking the diary…</p></div>
      </section>
    }>
      <BookingOptions now={now} closures={closures} diary={diary} calendar={calendar} source={source} timing={timing} />
    </Suspense>
  </AuthShell>;
}
