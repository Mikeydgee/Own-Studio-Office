import 'server-only';

import { notFound, redirect } from 'next/navigation';
import { clientViewerEnabled, safeClientPath } from '../../../lib/client-viewer';
import { studioAuthConfigured } from '../../../lib/config';
import { sessionClient } from '../../../lib/supabase';

export async function clientViewerSession(next?: string) {
  if (!clientViewerEnabled() || !studioAuthConfigured()) notFound();
  const db = await sessionClient();
  const { data, error } = await db.auth.getClaims();
  if (error || !data?.claims?.sub) redirect(`/client/sign-in?${new URLSearchParams({ next: safeClientPath(next) })}`);
  return db;
}
