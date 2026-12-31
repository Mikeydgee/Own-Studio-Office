import { NextResponse } from 'next/server';
import { authSessionActive } from '../../../../lib/access';
import { recordSessionTouch } from '../../../../lib/session-touch';
import { sessionClient } from '../../../../lib/supabase';
import { readTeam } from '../../../../lib/team-server';

export const dynamic = 'force-dynamic';

/** The Team room polls this small owner-only read, so new messages appear alone. */
export async function GET() {
  const db = await sessionClient();
  const { data } = await db.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  if (!(await authSessionActive(db, data?.claims?.session_id))) {
    return NextResponse.json({ error: 'This session has ended. Sign in again.' }, { status: 401 });
  }
  await recordSessionTouch(db);

  const { data: member } = await db.from('studio_members').select('role')
    .eq('user_id', userId).eq('enabled', true).maybeSingle();
  if (member?.role !== 'owner') return NextResponse.json({ error: 'Only the owner reads the Team room.' }, { status: 403 });

  const { data: team, error } = await readTeam(db);
  return NextResponse.json({ data: team, unavailable: error }, { headers: { 'Cache-Control': 'private, no-store' } });
}
