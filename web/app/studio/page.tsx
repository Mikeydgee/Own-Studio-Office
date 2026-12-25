import Link from 'next/link';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { requireMember } from '../../lib/access';
import { readWaitingCounts } from '../../lib/waiting';
import { Shell } from '../shell';
import { SectionTabs } from '../daybook/SectionTabs';
import { buildAppNav } from '../daybook/app-nav';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'Studio · Own. Studio Desk' };

/**
 * Studio: every system behind the studio in one place. Each row opens the
 * real, existing tool for that system; nothing is mocked or reimplemented.
 */
export default async function StudioPage() {
  const { db, owner, uid, email } = await requireMember();
  const nav = buildAppNav({ owner, allowed: null });
  const rows = nav.tabs.studio.filter((tab) => tab.id !== 'studio');
  const waiting = owner ? await readWaitingCounts(db).catch(() => null) : null;
  const counts = waiting && !waiting.error ? waiting.counts : null;
  const noteFor = (id: string) => {
    if (id === 'knowledge' && counts?.documents) return `${counts.documents} ${counts.documents === 1 ? 'document is' : 'documents are'} waiting for review`;
    if (id === 'templates' && counts?.templates) return `${counts.templates} ${counts.templates === 1 ? 'template is' : 'templates are'} waiting for approval`;
    return null;
  };

  return <Shell active="studio" owner={owner} email={email} viewer={uid}>
    <header className="db-page-head">
      <div className="db-page-head-copy">
        <p className="db-eyebrow">Studio systems</p>
        <h1>Studio<span className="db-period" aria-hidden="true" /></h1>
        <p className="db-lede">The systems behind the studio, in one quiet place. Each one opens the real tool, with your access unchanged.</p>
      </div>
      <div className="db-page-head-aside">
        {owner
          ? <Link className="db-btn db-btn--ghost" href="/ask">Ask Robin <ArrowUpRight size={15} aria-hidden="true" /></Link>
          : <Link className="db-btn db-btn--ghost" href="/work">Work queue <ArrowRight size={15} aria-hidden="true" /></Link>}
      </div>
    </header>
    <SectionTabs section="studio" active="studio" owner={owner} />

    <section className="db-list-section" aria-labelledby="studio-systems-title">
      <div className="db-section-head">
        <h2 id="studio-systems-title">Systems<span className="db-period" aria-hidden="true" /></h2>
        <span className="db-section-aside">{rows.length} {rows.length === 1 ? 'area' : 'areas'}</span>
      </div>
      <p className="db-section-lede">Website ideas, guides, templates, people, connections, AI controls, services and security.</p>
      <ul className="db-studio-list">
        {rows.map((row) => <li key={row.id} className="db-studio-row">
          <span className="db-studio-main">
            <strong>{row.label}</strong>
            <p>{row.hint}</p>
            {noteFor(row.id) && <small>{noteFor(row.id)}</small>}
          </span>
          <span className="db-studio-side">
            <Link className="db-btn db-btn--ghost" href={row.href}>Open {row.label} <ArrowRight size={15} aria-hidden="true" /></Link>
          </span>
        </li>)}
      </ul>
    </section>

    {owner && <section className="db-list-section" aria-labelledby="studio-watch-title">
      <div className="db-section-head">
        <h2 id="studio-watch-title">Keep an eye on<span className="db-period" aria-hidden="true" /></h2>
      </div>
      <ul className="db-studio-list">
        <li className="db-studio-row">
          <span className="db-studio-main">
            <strong>Studio activity</strong>
            <p>Live work events across the studio, filterable by who did what.</p>
          </span>
          <span className="db-studio-side">
            <Link className="db-btn db-btn--ghost" href="/work/activity">Open studio activity <ArrowRight size={15} aria-hidden="true" /></Link>
          </span>
        </li>
        <li className="db-studio-row">
          <span className="db-studio-main">
            <strong>Weekly brief</strong>
            <p>What moved, what needs a decision, and what is possible next week.</p>
          </span>
          <span className="db-studio-side">
            <Link className="db-btn db-btn--ghost" href="/brief">Open weekly brief <ArrowRight size={15} aria-hidden="true" /></Link>
          </span>
        </li>
      </ul>
    </section>}
  </Shell>;
}
