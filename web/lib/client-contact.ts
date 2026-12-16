export type ContactFields = {
  display_name: string;
  company: string | null;
  phone: string | null;
  contact_preference: 'phone' | 'email' | null;
  private_notes: string | null;
};

type ContactInput = { [K in keyof ContactFields as `p_${K}`]: ContactFields[K] };

// Missing fields are not requests to clear them. Only a submitted empty string clears a value.
function readField(form: FormData, name: keyof ContactFields, maxLength: number): string | undefined {
  const values = form.getAll(name);
  if (values.length !== 1 || typeof values[0] !== 'string') return;
  const value = values[0].replace(/\r\n/g, '\n').trim();
  const controls = name === 'private_notes' ? /[\x00-\x08\x0b-\x1f\x7f]/ : /[\x00-\x1f\x7f]/;
  if (value.length <= maxLength && !controls.test(value)) return value;
}

export function parseClientContact(form: FormData): { ok: true; fields: ContactInput } | { ok: false; error: string } {
  if (!(form instanceof FormData)) return { ok: false, error: 'Check the client details and try again.' };
  const name = readField(form, 'display_name', 160);
  const company = readField(form, 'company', 160);
  const phone = readField(form, 'phone', 40);
  const preference = readField(form, 'contact_preference', 5);
  const notes = readField(form, 'private_notes', 2000);
  if (!name) return { ok: false, error: 'Enter a client name of up to 160 characters.' };
  if (company === undefined) return { ok: false, error: 'Use a single line of up to 160 characters for the company.' };
  if (phone === undefined || (phone && (!/^[0-9+(). /xX-]{3,40}$/.test(phone) || !/\d/.test(phone)))) {
    return { ok: false, error: 'Enter a phone number of 3 to 40 characters, or leave it blank.' };
  }
  if (preference !== '' && preference !== 'email' && preference !== 'phone') {
    return { ok: false, error: 'Choose a preferred contact method or select No preference.' };
  }
  if (preference === 'phone' && !phone) return { ok: false, error: 'Add a phone number to choose Phone.' };
  if (notes === undefined) return { ok: false, error: 'Keep private notes to 2,000 characters or fewer.' };

  return { ok: true, fields: {
    p_display_name: name, p_company: company || null, p_phone: phone || null,
    p_contact_preference: preference || null, p_private_notes: notes || null
  } };
}
