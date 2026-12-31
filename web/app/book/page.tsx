import type { Metadata } from 'next';
import { Suspense } from 'react';
import { headers } from 'next/headers';
import { AuthShell } from '../auth-shell';
import { PublicAnalytics } from '../public-analytics';
import { publicSiteOrigin } from '../public-origin';
import { workerConfigured } from '../../lib/config';
import { bookingAvailability } from '../../lib/booking-availability';
import { BOOKING_DAYS, bookingSlots } from '../../lib/booking';
import { loadBookingClosures } from '../../lib/booking-closures';
import { bookingAttributionFields } from '../../lib/booking-attribution';
import { systemClient } from '../../lib/supabase';
import { BookingForm } from './booking-form';

export const dynamic = 'force-dynamic';

// GR-01: /book is one of the two crawlable public pages.
export function generateMetadata(): Metadata {
  const origin = publicSiteOrigin();
  const title = 'Book a visit — Own. Interior Design';
  const description = 'Request a consultation or site visit with Own. Interior Design in Nottingham or remote. The studio confirms the time, fee and availability within 2 working days.';
  return {
    title,
    description,
    robots: { index: true, follow: true },
    alternates: { canonical: `${origin}/book` },
    openGraph: {
      title, description, url: `${origin}/book`,
      siteName: 'Own. Interior Design', locale: 'en_GB', type: 'website'
    }
  };
}

const first = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] ?? '' : value ?? '';

export default async function BookPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  if (!workerConfigured()) {
    return <AuthShell>
      <PublicAnalytics />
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

  return <AuthShell>
    <PublicAnalytics />
    <p className="eyebrow">Own. Interior Design · Nottingham</p>
    <h1>Book a visit<span className="period">.</span></h1>
    <p className="prose">Choose a consultation or site visit to request a time. Wait for the studio to confirm it.</p>
    <ul className="booking-details">
      <li>Consultation: 30 minutes. Site visit: 60 minutes.</li>
      <li>Location: the Nottingham studio or remote.</li>
      <li>Fee and availability: the studio confirms both after your request.</li>
      <li>Reply time: within 2 working days.</li>
    </ul>
    <p className="muted">Find out more about the studio at <a className="text-link" href="https://www.own-id.co.uk" target="_blank" rel="noreferrer">own-id.co.uk</a>.</p>

    <Suspense fallback={<p className="notice" role="status">Checking the booking diary. This takes a moment.</p>}>
      <BookingDiary attribution={attribution} />
    </Suspense>
  </AuthShell>;
}

async function BookingDiary({ attribution }: { attribution: ReturnType<typeof bookingAttributionFields> }) {
  const db = systemClient();
  const closures = await loadBookingClosures(db);
  if (closures.unavailable) {
    return <p className="notice" role="alert">The booking diary could not be read. Please email <a className="text-link" href="mailto:desk@ownsupport.co.uk">desk@ownsupport.co.uk</a>.</p>;
  }

  const availability = await bookingAvailability(bookingSlots(new Date(), BOOKING_DAYS, closures.dates));
  const diaryUnavailable = availability.diary === 'unavailable';
  const calendarWarning = availability.calendar === 'unavailable';

  return <>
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
  </>;
}
