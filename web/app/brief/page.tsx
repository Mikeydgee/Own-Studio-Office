import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { loadWeeklyBrief } from '../../lib/brief';
import { londonToday } from '../../lib/growth';
import { ownerNotificationConfigured } from '../../lib/owner-notifications';
import { Shell } from '../shell';
import { BriefView } from './view';

export const dynamic = 'force-dynamic';

export default async function BriefPage({ searchParams }: {
  searchParams: Promise<{ notice?: string }>;
}) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const { notice } = await searchParams;
  const brief = await loadWeeklyBrief(db, londonToday());

  return <Shell active="brief" owner>
    <BriefView brief={brief} notice={notice} emailReady={ownerNotificationConfigured()} />
  </Shell>;
}
