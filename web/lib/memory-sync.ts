import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { flushMemories } from './agent-memory.ts';
import { deskMemoryOwnerId } from './memory-owner.ts';
import { mem0Settings, type Mem0Settings } from './mem0.ts';
import { systemClient } from './supabase.ts';

type MemoryDb = Pick<SupabaseClient, 'from'>;
type MemoryFetcher = (input: string, init: RequestInit) => Promise<Response>;

/**
 * Moves pending task and approval facts into Mem0 under the shared desk owner.
 * Throws when Mem0 refuses a fact so worker health shows the failure and the
 * next run tries again.
 */
export async function syncPendingMemories(deps: {
  db?: MemoryDb;
  settings?: Mem0Settings | null;
  ownerId?: string | null;
  limit?: number;
  fetcher?: MemoryFetcher;
} = {}): Promise<number> {
  const settings = deps.settings === undefined ? mem0Settings(process.env) : deps.settings;
  if (!settings) return 0;
  const owner = deps.ownerId === undefined ? await deskMemoryOwnerId(deps.db ?? systemClient()) : deps.ownerId;
  if (!owner) throw new Error('Agent memory owner unavailable');
  const db = deps.db ?? systemClient();
  const result = await flushMemories(db, settings, owner, deps.limit ?? 8, deps.fetcher);
  if (result.failed) throw new Error('Agent memory sync failed');
  return result.sent;
}
