import { NextResponse } from 'next/server';
import { sessionClient } from '../../../lib/supabase';
import type { ChatMessage } from '../../../lib/chat';

export const dynamic = 'force-dynamic';

/** The chat polls this small read, so a reply appears without a page refresh. */
export async function GET() {
  const db = await sessionClient();
  const { data } = await db.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });

  const { data: member } = await db.from('studio_members').select('role')
    .eq('user_id', userId).eq('enabled', true).maybeSingle();
  if (member?.role !== 'owner') return NextResponse.json({ error: 'Only the owner reads this chat.' }, { status: 403 });

  const { data: rows, error } = await db.from('studio_chat_messages')
    .select('id,author,body,state,attachments,created_at')
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(60);
  if (error) return NextResponse.json({ error: 'The chat is unavailable.' }, { status: 503 });

  return NextResponse.json({
    messages: [...((rows ?? []) as ChatMessage[])].reverse()
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}
