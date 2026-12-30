import Link from 'next/link';
import { AuthShell } from '../shell';
import { workerConfigured } from '../../lib/config';
import { bookingAvailability } from '../../lib/booking-availability';
import { BOOKING_DAYS, bookingSlots } from '../../lib/booking';
import { loadBookingClosures } from '../../lib/booking-closures';
import { bookingSourceFieldsFromSearch } from '../../lib/booking-source';
import { systemClient } from '../../lib/supabase';
import { BookingForm } from './booking-form';

export const dynamic = 'force-dynamic';

const visitDetails = [
  ['Visit length', 'A consultation is a focused conversation about your space; a site visit takes in the property. The studio agrees the time needed when it confirms your appointment.'],
  ['Fee basis', 'Your consultation fee or site-visit quote is confirmed in writing before the visit. Requesting a time here does not charge you.'],
  ['Format and location', 'The studio confirms whether your visit is online or in person, and the Nottingham location or property address, when it confirms your time.'],
  ['Response time', 'The studio replies within 2 working days. Your appointment is only booked once the studio confirms it by email.']
];

function Unavailable() {
  return <AuthShell layout="page">
    <p className="eyebrow">Own. Interior Design</p>
    <h1>Book a visit<span className="period" aria-hidden="true" /></h1>
    <p className="prose">The booking diary is not available right now. Please email <a className="text-link" href="mailto:desk@ownsupport.co.uk">desk@ownsupport.co.uk</a>.</p>
  </AuthShell>;
}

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

export default async function BookPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!workerConfigured()) return <Unavailable />;

  const params = await searchParams;
  const source = bookingSourceFieldsFromSearch(params);
  const closures = await loadBookingClosures(systemClient());
  if (closures.unavailable) return <Unavailable />;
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
        <VisitDetails />
        <section className="panel">
          <div className="panel-heading"><div><p className="eyebrow">Request a time</p><h2>When would you like to meet?</h2></div></div>
          <div className="project-card-body">
            <BookingForm slots={availability.available} source={source} />
          </div>
        </section>
      </> : <>
        <VisitDetails />
        <p className="notice notice--quiet" role="status">No times are open in the next two weeks. Please email <a className="text-link" href="mailto:desk@ownsupport.co.uk">desk@ownsupport.co.uk</a>.</p>
      </>}
  </AuthShell>;
}
