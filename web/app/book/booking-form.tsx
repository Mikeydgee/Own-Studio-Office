'use client';

import { useActionState, useRef } from 'react';
import Link from 'next/link';
import type { BookingSlot, BookingState } from '../../lib/booking';
import { createBooking } from './actions';
import { trackBookingFormStart } from '../web-measure';

export interface BookingSourceFields {
  utmSource: string; utmMedium: string; utmCampaign: string; campaignCode: string;
}

interface BookingAttributionFields {
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  utm_term?: string;
  referrer?: string;
}

export function BookingForm({ slots, source, attribution = {} }: {
  slots: BookingSlot[];
  source?: BookingSourceFields;
  attribution?: BookingAttributionFields;
}) {
  const [state, action, pending] = useActionState(createBooking, {} as BookingState);
  const started = useRef(false);

  if (state.ok) {
    return <section className="stack" aria-live="polite">
      <p className="notice" role="status">{state.message}</p>
      {state.when && <p>Requested time: <strong>{state.when}</strong> · Europe/London</p>}
    </section>;
  }

  const typed = state.values;
  return <form action={action} key={typed ? JSON.stringify(typed) : 'fresh'} className="stack" data-measure="booking"
    onInput={() => { if (!started.current) { started.current = true; trackBookingFormStart('book'); } }}>
    <div className="form-grid">
      <label>Your name<input name="name" required maxLength={120} autoComplete="name" defaultValue={typed?.name ?? ''} /></label>
      <label>Email<input name="email" type="email" required maxLength={254} autoComplete="email" defaultValue={typed?.email ?? ''} /></label>
      <label>Phone (optional)<input name="phone" maxLength={40} autoComplete="tel" defaultValue={typed?.phone ?? ''} /></label>
      <label>Visit type<select name="kind" defaultValue={typed?.kind === 'site_visit' ? 'site_visit' : 'consultation'}>
        <option value="consultation">Consultation</option>
        <option value="site_visit">Site visit</option>
      </select></label>
    </div>
    <label>Time<select name="slot" required defaultValue={slots.some((slot) => slot.start === typed?.slot) ? typed!.slot : ''}>
      <option value="" disabled>Choose a time</option>
      {slots.map((slot) => <option value={slot.start} key={slot.start}>{slot.label}</option>)}
    </select></label>
    <label>What would you like to discuss?<textarea name="notes" maxLength={2000} rows={4} defaultValue={typed?.notes ?? ''} placeholder="Tell the studio about the space, the project or the visit." /></label>
    <label className="checkbox"><input name="consent" type="checkbox" value="yes" required defaultChecked={typed?.consent === 'yes'} /> I agree to be contacted about this booking.</label>
    <p className="muted">We use your details only to arrange and confirm this visit. Read the <Link className="text-link" href="/privacy">privacy notice</Link>.</p>
    <input type="hidden" name="utm_source" value={source?.utmSource ?? attribution.utm_source ?? ''} />
    <input type="hidden" name="utm_medium" value={source?.utmMedium ?? attribution.utm_medium ?? ''} />
    <input type="hidden" name="utm_campaign" value={source?.utmCampaign ?? attribution.utm_campaign ?? ''} />
    <input type="hidden" name="utm_content" value={attribution.utm_content ?? ''} />
    <input type="hidden" name="utm_term" value={attribution.utm_term ?? ''} />
    <input type="hidden" name="referrer" value={attribution.referrer ?? ''} />
    {source && <input type="hidden" name="campaign_code" value={source.campaignCode} />}
    <input className="sr-only" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" />
    <button className="button" disabled={pending}>{pending ? 'Requesting…' : 'Request booking'}</button>
    {state.message && <p className="notice" role="alert">{state.message}</p>}
  </form>;
}
