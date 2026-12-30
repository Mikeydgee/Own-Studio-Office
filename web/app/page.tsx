import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { requireMember } from '../lib/access';
import { Shell } from './shell';
import { TodayScreen } from './today/TodayScreen';
import { WorkScreen } from './work/WorkScreen';
import { activityQueueState } from '../lib/work-activity-navigation';
import { DESK_THEME_COOKIE, resolveDeskTheme } from './daybook/desk-theme';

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
  if (params.view === 'activity') {
    if (!owner) redirect('/work');
    const state = activityQueueState(params);
    const back = new URLSearchParams();
    if (state.filter) back.set('filter', state.filter);
    if (state.agent) back.set('agent', state.agent);
    if (state.page > 1) back.set('page', String(state.page));
    const search = back.toString();
    redirect(`/work/activity${search ? `?${search}` : ''}`);
  }

  const workMode = WORK_KEYS.some((key) => typeof params[key] === 'string');
  if (workMode) {
    return <Shell active="work-queue" owner={owner} email={email} viewer={uid} focusedQueue>
      <WorkScreen params={params} />
    </Shell>;
  }

  // The landing page rides the Drafting Room theme: evening unless Day light was chosen.
  const deskTheme = resolveDeskTheme((await cookies()).get(DESK_THEME_COOKIE)?.value);
  return <Shell active="today" owner={owner} email={email} viewer={uid} deskTheme={deskTheme}>
    <TodayScreen params={params} deskTheme={deskTheme} />
  </Shell>;
}
