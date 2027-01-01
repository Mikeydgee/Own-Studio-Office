import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * One shared Mem0 owner scope for the desk. Chat, tasks, approvals and the
 * worker sync all use this id, so every agent reads the same facts. The latest
 * owner chat author keeps existing facts visible; new desks fall back to the
 * first enabled owner in a stable order.
 */
export async function deskMemoryOwnerId(db: Pick<SupabaseClient, 'from'>): Promise<string | null> {
  try {
    const { data: chat } = await db.from('studio_chat_messages').select('owner_user_id')
      .eq('author', 'owner').not('owner_user_id', 'is', null)
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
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
