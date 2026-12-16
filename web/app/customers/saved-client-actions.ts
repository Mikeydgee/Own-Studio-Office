'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { isEnquiryId } from '../../lib/studio';
import { readSavedClients, type SavedClientPage } from './saved-client-data';

const searchTerm = (value: unknown) => typeof value === 'string' ? value.trim().slice(0, 254) : '';

// POST keeps search terms, including exact email addresses, out of the URL.
export async function browseSavedClients(previous: SavedClientPage, form: FormData): Promise<SavedClientPage> {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');

  const mode = form.get('mode');
  if (mode === 'next' || mode === 'previous') {
    const term = searchTerm(previous?.term);
    const trail = Array.isArray(previous?.cursors) ? previous.cursors.slice(-100).filter(isEnquiryId) : [];
    if (mode === 'previous') return readSavedClients(db, term, trail.slice(0, -1));
    const after = Array.isArray(previous?.rows) ? previous.rows.at(-1)?.id : null;
    if (!isEnquiryId(after) || trail.includes(after)) return readSavedClients(db, term, trail);
    return readSavedClients(db, term, [...trail, after]);
  }
  return readSavedClients(db, mode === 'clear' ? '' : searchTerm(form.get('term')));
}
