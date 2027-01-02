import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * One stable Mem0 owner scope for the desk. Chat, tasks, approvals and the
 * worker sync all use this id, so every agent reads the same facts. The scope
 * is written once to studio_memory_scope and does not follow whichever owner
 * chats last. If the row is missing, the first choice is stored and reused.
 */
const scopeTable = 'studio_memory_scope';

async function storedMemoryOwner(db: Pick<SupabaseClient, 'from'>): Promise<string | null> {
  try {
    const { data, error } = await db.from(scopeTable).select('owner_user_id')
      .eq('singleton', true).maybeSingle();
    return !error && data && typeof data.owner_user_id === 'string' && data.owner_user_id
      ? data.owner_user_id : null;
  } catch {
    return null;
  }
}

async function firstMemoryOwner(db: Pick<SupabaseClient, 'from'>): Promise<string | null> {
  try {
    const { data: chat } = await db.from('studio_chat_messages').select('owner_user_id')
      .eq('author', 'owner').not('owner_user_id', 'is', null)
      .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1).maybeSingle();
    if (chat && typeof chat.owner_user_id === 'string' && chat.owner_user_id) return chat.owner_user_id;
  } catch {
    // Fall through to the owner member row.
  }
  try {
    const { data: owner } = await db.from('studio_members').select('user_id')
      .eq('role', 'owner').eq('enabled', true).order('user_id', { ascending: true }).limit(1).maybeSingle();
    return owner && typeof owner.user_id === 'string' ? owner.user_id : null;
  } catch {
    return null;
  }
}

export async function deskMemoryOwnerId(db: Pick<SupabaseClient, 'from'>): Promise<string | null> {
  const stored = await storedMemoryOwner(db);
  if (stored) return stored;
  const candidate = await firstMemoryOwner(db);
  if (!candidate) return null;
  let persisted = false;
  try {
    const { error } = await db.from(scopeTable).insert({ singleton: true, owner_user_id: candidate });
    persisted = !error;
  } catch {
    persisted = false;
  }
  // Another request may have stored its choice first. Always use the stored row.
  const saved = await storedMemoryOwner(db);
  if (saved) return saved;
  return persisted ? candidate : null;
}
