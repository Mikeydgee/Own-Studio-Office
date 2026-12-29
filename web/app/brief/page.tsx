import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { briefFocusStep, loadWeeklyBrief } from '../../lib/brief';
import { londonToday } from '../../lib/growth';
import { ownerNotificationConfigured } from '../../lib/owner-notifications';
import { Shell } from '../shell';
import { briefEmailPreview } from './email-preview';
import { BriefView } from './view';

export const dynamic = 'force-dynamic';

export default async function BriefPage({ searchParams }: {
  searchParams: Promise<{ notice?: string; open?: string }>;
}) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const { notice, open } = await searchParams;
  const brief = await loadWeeklyBrief(db, londonToday());

  return <Shell active="brief" owner>
    <BriefView brief={brief} focusStep={briefFocusStep(brief)} notice={notice} emailReady={ownerNotificationConfigured()}
      emailPreview={briefEmailPreview(brief)} openItem={open} />
  </Shell>;
}
