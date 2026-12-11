import { requireMember } from '../../lib/access';
import { draftTiming, type OfficeWork } from '../../lib/office';
import { RefreshWorkspace } from '../refresh-workspace';
import { Shell } from '../shell';
import { OfficeView } from './view';

export const dynamic = 'force-dynamic';

export default async function Office() {
  const { db, owner } = await requireMember();
  const { data, error } = await db.rpc('studio_office_work');
  const work = (data ?? []) as OfficeWork[];
  const now = new Date();
  const drafting = work.some(({ task }) => task.status === 'running' && draftTiming(task.claimed_at, null, now).active);

  return <Shell active="office" owner={owner}>
    <RefreshWorkspace interval={drafting ? 10_000 : 30_000} />
    <OfficeView work={work} owner={owner} now={now} unavailable={Boolean(error)} />
  </Shell>;
}
