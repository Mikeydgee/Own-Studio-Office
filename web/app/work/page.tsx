import { requireMember } from '../../lib/access';
import { Shell } from '../shell';
import { WorkScreen } from './WorkScreen';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'Work · Own. Studio Desk' };

/** Work: the studio queue and task review. */
export default async function WorkPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { owner, uid, email } = await requireMember();
  const params = await searchParams;
  return <Shell active="work-queue" owner={owner} email={email} viewer={uid} focusedQueue>
    <WorkScreen params={params} />
  </Shell>;
}
