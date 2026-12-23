import { headers } from 'next/headers';
import { AuthShell } from '../shell';
import { workerConfigured } from '../../lib/config';
import { bookingAvailability } from '../../lib/booking-availability';
import { bookingSlots } from '../../lib/booking';
import { bookingAttributionFields } from '../../lib/booking-attribution';
import { BookingForm } from './booking-form';

export const dynamic = 'force-dynamic';

const first = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] ?? '' : value ?? '';

export default async function BookPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  if (!workerConfigured()) {
    return <AuthShell>
      <p className="eyebrow">Own. Interior Design</p>
      <h1>Book a visit<span className="period">.</span></h1>
      <p className="prose">The booking diary is not available right now. Please email <a className="text-link" href="mailto:desk@ownsupport.co.uk">desk@ownsupport.co.uk</a>.</p>
    </AuthShell>;
  }

  const incoming = await headers();
  const attribution = bookingAttributionFields({
    utmSource: first(params.utm_source), utmMedium: first(params.utm_medium),
    utmCampaign: first(params.utm_campaign), utmContent: first(params.utm_content),
    utmTerm: first(params.utm_term), referrer: incoming.get('referer') ?? ''
  });
  const availability = await bookingAvailability(bookingSlots(new Date()));
  const diaryUnavailable = availability.diary === 'unavailable';
  const calendarWarning = availability.calendar === 'unavailable';

  return <AuthShell>
    <p className="eyebrow">Own. Interior Design · Nottingham</p>
    <h1>Book a visit<span className="period">.</span></h1>
    <p className="prose">Choose a consultation or site visit to request a time. Wait for the studio to confirm it.</p>

    {diaryUnavailable ? <p className="notice" role="alert">The booking diary could not be read. Please email <a className="text-link" href="mailto:desk@ownsupport.co.uk">desk@ownsupport.co.uk</a>.</p>
      : availability.available.length ? <>
        {calendarWarning && <p className="notice" role="status">The studio calendar could not be checked. Treat the time as a request until the studio confirms it.</p>}
        <section className="panel">
          <div className="panel-heading"><div><p className="eyebrow">Request a time</p><h2>When would you like to meet?</h2></div></div>
          <div className="project-card-body">
            <BookingForm slots={availability.available} attribution={attribution} />
          </div>
        </section>
      </> : <p className="notice" role="status">No times are open in the next two weeks. Please email <a className="text-link" href="mailto:desk@ownsupport.co.uk">desk@ownsupport.co.uk</a>.</p>}
  </AuthShell>;
}
