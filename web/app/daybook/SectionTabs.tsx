import Link from 'next/link';
import { buildAppNav, type DaybookPrimaryKey } from './app-nav';

const SECTION_LABEL: Record<DaybookPrimaryKey, string> = {
  today: 'Today', work: 'Work', projects: 'Projects', clients: 'Clients', money: 'Money', studio: 'Studio'
};

/**
 * Plain-text secondary tabs under a page title. Each tab is a real route, so
 * every existing tool keeps its own URL, bookmark and browser history entry.
 */
export function SectionTabs({ section, active, owner }: {
  section: DaybookPrimaryKey;
  active: string;
  owner: boolean;
}) {
  const nav = buildAppNav({ owner, allowed: null });
  const tabs = nav.tabs[section];
  if (tabs.length < 2) return null;
  return <nav className="db-tabs db-app-tabs" aria-label={`${SECTION_LABEL[section]} sections`}>
    {tabs.map((tab) => <Link
      key={tab.id}
      href={tab.href}
      className="db-tab"
      aria-current={tab.id === active ? 'page' : undefined}
    >{tab.label}</Link>)}
  </nav>;
}
