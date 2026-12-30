import 'server-only';

import type { sessionClient } from '../../lib/supabase';

export type DirectoryOrder = 'recent' | 'az';

export interface DirectoryEntry {
  project_id: string;
  client_name: string | null;
  client_company: string | null;
  project_title: string;
}

export interface DirectoryPage {
  term: string;
  order: DirectoryOrder;
  cursors: string[];
  entries: DirectoryEntry[] | null;
  more: boolean;
}

const pageSize = 25;

export async function readClientDirectory(db: Awaited<ReturnType<typeof sessionClient>>, term = '',
  order: DirectoryOrder = 'recent', cursors: string[] = []): Promise<DirectoryPage> {
  const { data, error } = await db.rpc('studio_owner_client_directory', {
    p_term: term, p_after: cursors.at(-1) ?? null, p_order: order
  });
  if (error || !Array.isArray(data)) return { term, order, cursors, entries: null, more: false };
  const entries = data as DirectoryEntry[];
  return { term, order, cursors, entries: entries.slice(0, pageSize), more: entries.length > pageSize };
}
