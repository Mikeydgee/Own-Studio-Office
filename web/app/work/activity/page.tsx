import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { requireMember } from '../../../lib/access';
import { readStudioFeed } from '../../../lib/studio-feed';
import { Shell } from '../../shell';
import { StudioFeed } from '../../studio-feed';
import { SectionTabs } from '../../daybook/SectionTabs';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'Studio activity · Own. Studio Desk' };

type Query = Record<string, string | string[] | undefined>;

/**
 * Studio activity, moved off Today onto its own Work route. Filter links that
 * carried return context to the queue keep it in the Back link.
 */
export default async function StudioActivityPage({ searchParams }: { searchParams: Promise<Query> }) {
  const { db, owner, uid, email } = await requireMember();
  if (!owner) redirect('/work');
  const params = await searchParams;
  const { feed, error } = await readStudioFeed(db);
  const back = new URLSearchParams();
  const filter = typeof params.filter === 'string' && params.filter !== 'all' ? params.filter : null;
  const agent = typeof params.agent === 'string' && /^[a-z0-9-]{1,32}$/i.test(params.agent) ? params.agent : null;
  const page = typeof params.page === 'string' && /^\d{1,5}$/.test(params.page) && params.page !== '1' ? params.page : null;
  if (filter) back.set('filter', filter);
  if (agent) back.set('agent', agent);
  if (page) back.set('page', page);
  const search = back.toString();
  const workHref = `/work${search ? `?${search}` : ''}`;

  return <Shell active="work-queue" owner={owner} email={email} viewer={uid} focusedQueue>
    <header className="db-page-head">
      <div className="db-page-head-copy">
        <p className="db-eyebrow">Studio work</p>
        <h1>Studio activity<span className="db-period" aria-hidden="true" /></h1>
        <p className="db-lede">Live activity across the studio. Work filters apply again when you go back to the queue.</p>
      </div>
      <div className="db-page-head-aside">
        <Link className="db-btn db-btn--ghost" href={workHref}><ArrowLeft size={15} aria-hidden="true" /> Back to Work</Link>
      </div>
    </header>
    <SectionTabs section="work" active="" owner={owner} />
    {feed
      ? <StudioFeed initial={feed} unavailable={error} />
      : <p role="alert" className="db-notice db-notice--alert">Studio activity could not be loaded. Refresh to try again.</p>}
  </Shell>;
}
