import type { ContactFields } from '../../../lib/client-contact';

export function ClientContactFields({ client, hasEmail = true }: { client?: ContactFields; hasEmail?: boolean }) {
  return <>
    <div className="form-grid">
      <label>Client name<input name="display_name" autoFocus={!!client} defaultValue={client?.display_name} required maxLength={160} /></label>
      <label>Company<input name="company" defaultValue={client?.company ?? ''} maxLength={160} /></label>
      <label>Phone<input type="tel" name="phone" defaultValue={client?.phone ?? ''} maxLength={40} /></label>
      <label>Preferred contact<select name="contact_preference" defaultValue={client?.contact_preference ?? ''}>
        <option value="">No preference</option>
        <option value="email" disabled={!hasEmail}>Email{!hasEmail && ' (add an address first)'}</option>
        <option value="phone">Phone</option>
      </select></label>
    </div>
    <label>Private notes<textarea name="private_notes" rows={4} maxLength={2000}
      defaultValue={client?.private_notes ?? ''} /></label>
  </>;
}
