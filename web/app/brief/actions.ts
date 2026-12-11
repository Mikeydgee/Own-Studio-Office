'use server';

import { randomUUID } from 'node:crypto';
import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { briefPayload, loadWeeklyBrief } from '../../lib/brief';
import { londonToday } from '../../lib/growth';
import { ownerNotificationConfigured } from '../../lib/owner-notifications';
import { systemClient } from '../../lib/supabase';

/** Queue the brief through the existing owner email path. No direct send. */
export async function emailBrief() {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  if (!ownerNotificationConfigured()) redirect('/brief?notice=email-off');

  const brief = await loadWeeklyBrief(db, londonToday());
  const { error } = await systemClient().from('studio_notifications').insert({
    event_key: `brief:${brief.window.from}:manual:${randomUUID()}`,
    kind: 'weekly_brief',
    payload: briefPayload(brief)
  });
  redirect(`/brief?notice=${error ? 'email-failed' : 'email-queued'}`);
}
