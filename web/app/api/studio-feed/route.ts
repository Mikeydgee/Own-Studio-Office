import { NextResponse } from 'next/server';
import { readStudioFeed } from '../../../lib/studio-feed';
import { authSessionActive } from '../../../lib/access';
import { recordSessionTouch } from '../../../lib/session-touch';
import { sessionClient } from '../../../lib/supabase';

export const dynamic = 'force-dynamic';

/** The Today feed polls this small read, so new work appears without a refresh. */
export async function GET() {
  const db = await sessionClient();
  const { data } = await db.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  if (!(await authSessionActive(db, data?.claims?.session_id))) return NextResponse.json({ error: 'This session has ended. Sign in again.' }, { status: 401 });
  await recordSessionTouch(db);

  const { data: member } = await db.from('studio_members').select('role')
    .eq('user_id', userId).eq('enabled', true).maybeSingle();
  if (member?.role !== 'owner') return NextResponse.json({ error: 'Only the owner reads the studio feed.' }, { status: 403 });

  const { feed, error } = await readStudioFeed(db);
  return NextResponse.json({ feed, unavailable: error }, { headers: { 'Cache-Control': 'private, no-store' } });
}
