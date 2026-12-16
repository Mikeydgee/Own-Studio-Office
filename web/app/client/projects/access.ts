import 'server-only';

import { notFound, redirect } from 'next/navigation';
import { isUuid } from '../../../lib/client-portal';
import { clientViewerEnabled, safeClientPath } from '../../../lib/client-viewer';
import { studioAuthConfigured } from '../../../lib/config';
import { sessionClient } from '../../../lib/supabase';

// The browser JWT may outlive its Auth session. The database repeats this
// check inside each scope proof so a server preflight is not an entitlement.
export async function activeClientViewerSession() {
  if (!clientViewerEnabled() || !studioAuthConfigured()) return null;
  try {
    const db = await sessionClient();
    const { data, error } = await db.auth.getClaims();
    const claims = data?.claims;
    if (error || !claims?.sub || typeof claims.session_id !== 'string' || !isUuid(claims.session_id)) return null;
    const active = await db.rpc('studio_auth_session_active');
    return !active.error && active.data === true ? db : null;
  } catch {
    return null;
  }
}

export async function clientViewerSession(next?: string) {
  if (!clientViewerEnabled() || !studioAuthConfigured()) notFound();
  const db = await activeClientViewerSession();
  if (!db) redirect(`/client/sign-in?${new URLSearchParams({ next: safeClientPath(next) })}`);
  return db;
}
