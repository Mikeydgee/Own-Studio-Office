import 'server-only';
import { redirect } from 'next/navigation';
import { studioAuthConfigured } from './config';
import { sessionClient } from './supabase';

export async function requireMember(requireMfa = true) {
  if (!studioAuthConfigured()) redirect('/sign-in');
  const db = await sessionClient();
  const { data } = await db.auth.getClaims();
  const claims = data?.claims;
  if (!claims?.sub) redirect('/sign-in');
  const { data: member } = await db.from('studio_members').select('role')
    .eq('user_id', claims.sub).eq('enabled', true).maybeSingle();
  if (!member || !['owner', 'staff'].includes(member.role)) redirect('/sign-in?status=denied');
  if (requireMfa && claims.aal !== 'aal2') redirect('/mfa');
  const sessionId = typeof claims.session_id === 'string' ? claims.session_id : null;
  return { db, uid: claims.sub, sessionId, email: claims.email, owner: member.role === 'owner', aal: claims.aal };
}
