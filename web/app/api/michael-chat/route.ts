import { NextResponse } from 'next/server';
import { chatColumns, chatMessage, chatNeedsInput, type ChatMessageRow } from '../../../lib/chat';
import { authSessionActive } from '../../../lib/access';
import { outboundConfigured } from '../../../lib/config';
import { readRobinActionMetadata } from '../../../lib/robin-client-email-change';
import { recordSessionTouch } from '../../../lib/session-touch';
import { sessionClient } from '../../../lib/supabase';

export const dynamic = 'force-dynamic';

/** The chat polls this small read, so a reply appears without a page refresh. */
export async function GET() {
  const db = await sessionClient();
  const { data } = await db.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  if (!(await authSessionActive(db, data?.claims?.session_id))) return NextResponse.json({ error: 'This session has ended. Sign in again.' }, { status: 401 });
  await recordSessionTouch(db);

  const { data: member } = await db.from('studio_members').select('role')
    .eq('user_id', userId).eq('enabled', true).maybeSingle();
  if (member?.role !== 'owner') return NextResponse.json({ error: 'Only the owner reads this chat.' }, { status: 403 });

  const { data: rows, error } = await db.from('studio_chat_messages')
    .select(chatColumns)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(60);
  if (error) return NextResponse.json({ error: 'The chat is unavailable.' }, { status: 503 });

  const recent = [...((rows ?? []) as ChatMessageRow[])].reverse().map(chatMessage);
  const messages = await readRobinActionMetadata(db, recent, { outbound: outboundConfigured() });
  return NextResponse.json({ messages, needsInput: chatNeedsInput(messages) },
    { headers: { 'Cache-Control': 'private, no-store' } });
}
