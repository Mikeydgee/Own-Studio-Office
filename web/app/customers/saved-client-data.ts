import 'server-only';

import type { sessionClient } from '../../lib/supabase';

export interface SavedClientRow {
  id: string;
  display_name: string;
  company: string | null;
}

export interface SavedClientPage {
  term: string;
  cursors: string[];
  rows: SavedClientRow[] | null;
  more: boolean;
}

const pageSize = 25;

export async function readSavedClients(db: Awaited<ReturnType<typeof sessionClient>>, term = '',
  cursors: string[] = []): Promise<SavedClientPage> {
  const { data, error } = await db.rpc('studio_owner_saved_clients', {
    p_term: term, p_after: cursors.at(-1) ?? null
  });
  if (error || !Array.isArray(data)) return { term, cursors, rows: null, more: false };
  const rows = (data as SavedClientRow[]).slice(0, pageSize).map(({ id, display_name, company }) => ({
    id, display_name, company
  }));
  return { term, cursors, rows, more: data.length > pageSize };
}
