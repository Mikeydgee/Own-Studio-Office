'use client';

import { useActionState } from 'react';
import type { BookingSlot, BookingState } from '../../lib/booking';
import { createBooking } from './actions';

interface BookingAttributionFields {
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  utm_term?: string;
  referrer?: string;
}

export function BookingForm({ slots, attribution = {} }: {
  slots: BookingSlot[];
  attribution?: BookingAttributionFields;
}) {
  const [state, action, pending] = useActionState(createBooking, {} as BookingState);

  if (state.ok) {
    return <section className="stack" aria-live="polite">
      <p className="notice" role="status">{state.message}</p>
      {state.when && <p>Requested time: <strong>{state.when}</strong> · Europe/London</p>}
    </section>;
  }

  return <form action={action} className="stack">
    <div className="form-grid">
      <label>Your name<input name="name" required maxLength={120} autoComplete="name" /></label>
      <label>Email<input name="email" type="email" required maxLength={254} autoComplete="email" /></label>
      <label>Phone (optional)<input name="phone" maxLength={40} autoComplete="tel" /></label>
      <label>Visit type<select name="kind" defaultValue="consultation">
        <option value="consultation">Consultation</option>
        <option value="site_visit">Site visit</option>
      </select></label>
    </div>
    <label>Time<select name="slot" required defaultValue="">
      <option value="" disabled>Choose a time</option>
      {slots.map((slot) => <option value={slot.start} key={slot.start}>{slot.label}</option>)}
    </select></label>
    <label>What would you like to discuss?<textarea name="notes" maxLength={2000} rows={4} placeholder="Tell the studio about the space, the project or the visit." /></label>
    <label className="checkbox"><input name="consent" type="checkbox" value="yes" required /> I agree to be contacted about this booking. <a className="text-link" href="https://www.own-id.co.uk/legal/privacy" target="_blank" rel="noreferrer">Privacy notice</a></label>
    <input type="hidden" name="utm_source" value={attribution.utm_source ?? ''} />
    <input type="hidden" name="utm_medium" value={attribution.utm_medium ?? ''} />
    <input type="hidden" name="utm_campaign" value={attribution.utm_campaign ?? ''} />
    <input type="hidden" name="utm_content" value={attribution.utm_content ?? ''} />
    <input type="hidden" name="utm_term" value={attribution.utm_term ?? ''} />
    <input type="hidden" name="referrer" value={attribution.referrer ?? ''} />
    <input className="sr-only" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" />
    <button className="button" disabled={pending}>{pending ? 'Requesting…' : 'Request booking'}</button>
    {state.message && <p className="notice" role="alert">{state.message}</p>}
  </form>;
}
