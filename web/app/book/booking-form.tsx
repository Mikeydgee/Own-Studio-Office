'use client';

import { useActionState } from 'react';
import type { BookingSlot, BookingState } from '../../lib/booking';
import { createBooking } from './actions';

function downloadInvite(ics: string) {
  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'own-studio-booking.ics';
  link.click();
  URL.revokeObjectURL(url);
}

export function BookingForm({ slots }: { slots: BookingSlot[] }) {
  const [state, action, pending] = useActionState(createBooking, {} as BookingState);

  if (state.ok) {
    return <section className="stack" aria-live="polite">
      <p className="notice" role="status">{state.message}</p>
      {state.when && <p><strong>{state.when}</strong> · Europe/London</p>}
      {state.ics && <div className="project-buttons">
        <button className="button secondary" type="button" onClick={() => state.ics && downloadInvite(state.ics)}>Download invite</button>
        <a className="button secondary" href="/book">Book another time</a>
      </div>}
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
    <label className="checkbox"><input name="consent" type="checkbox" value="yes" required /> I agree to be contacted about this booking.</label>
    <input className="sr-only" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" />
    <button className="button" disabled={pending}>{pending ? 'Requesting…' : 'Request booking'}</button>
    {state.message && <p className="notice" role="alert">{state.message}</p>}
  </form>;
}
