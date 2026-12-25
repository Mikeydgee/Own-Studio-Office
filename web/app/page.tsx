import { redirect } from 'next/navigation';
import { requireMember } from '../lib/access';
import { Shell } from './shell';
import { TodayScreen } from './today/TodayScreen';
import { WorkScreen } from './work/WorkScreen';

export const dynamic = 'force-dynamic';

type Query = Record<string, string | string[] | undefined>;

/** Old links and server-action redirects that still address the work queue at "/". */
const WORK_KEYS = ['view', 'task', 'filter', 'agent', 'page', 'new', 'notice', 'mail'] as const;

/**
 * Today at "/", and the old Work queue URLs. Server actions and bookmarks
 * still use "/?task=…", "/?filter=…" and "/?view=queue"; those keep rendering
 * the real queue and review so every existing redirect and anchor works.
 */
export default async function Home({ searchParams }: { searchParams: Promise<Query> }) {
  const { owner, uid, email } = await requireMember();
  const params = await searchParams;

  // Chat links used to open a floating sheet on Today. Robin is now a page.
  const chat = typeof params.chat === 'string' ? params.chat : null;
  if (owner && chat && /^[\da-f-]{36}$/i.test(chat)) redirect(`/ask?chat=${encodeURIComponent(chat)}`);

  // Studio activity moved off Today onto its own Work route; keep its filters.
  if (owner && params.view === 'activity') {
    const back = new URLSearchParams();
    const filter = typeof params.filter === 'string' && params.filter !== 'all' ? params.filter : null;
    const agent = typeof params.agent === 'string' && /^[a-z0-9-]{1,32}$/i.test(params.agent) ? params.agent : null;
    const page = typeof params.page === 'string' && /^\d{1,5}$/.test(params.page) && params.page !== '1' ? params.page : null;
    if (filter) back.set('filter', filter);
    if (agent) back.set('agent', agent);
    if (page) back.set('page', page);
    const search = back.toString();
    redirect(`/work/activity${search ? `?${search}` : ''}`);
  }

  const workMode = WORK_KEYS.some((key) => typeof params[key] === 'string');
  if (workMode) {
    return <Shell active="work-queue" owner={owner} email={email} viewer={uid} focusedQueue>
      <WorkScreen params={params} />
    </Shell>;
  }

  return <Shell active="today" owner={owner} email={email} viewer={uid}>
    <TodayScreen params={params} />
  </Shell>;
}
