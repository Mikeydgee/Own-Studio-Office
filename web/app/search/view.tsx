'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import {
  ArrowRight, BookOpen, BriefcaseBusiness, ClipboardList, FileText, Inbox, Mail, MessageCircleQuestion,
  Paperclip, Send, Sparkles, StickyNote, TrendingUp, Users, Search
} from 'lucide-react';
import {
  searchExamples, searchKindOrder, searchKindSingular, type SearchGroup, type SearchKind, type SearchResult
} from '../../lib/search';
import { addRecent, recentSearchKey, type RecentItem } from '../../lib/recent-search';
import { visibleSearchKinds, type SearchScope } from '../../lib/search-target';
import { searchKindLabels } from '../../lib/search';

let tabRecent: { scope: string; items: RecentItem[] } | null = null;

const kindIcons = {
  task: ClipboardList,
  project: BriefcaseBusiness,
  enquiry: Inbox,
  customer: Users,
  question: MessageCircleQuestion,
  followup: Send,
  quote: FileText,
  note: StickyNote,
  document: BookOpen,
  template: Mail,
  file: Paperclip,
  lead: TrendingUp
} as const;

const dateText = (value: string | null) => {
  if (!value) return '';
  const date = value.length === 10 ? new Date(`${value}T12:00:00Z`) : new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'short', timeZone: 'Europe/London'
  }).format(date);
};

const splitAction = (action: string) => {
  const [path, query = ''] = action.split('?');
  return { path: path || '/search', extras: [...new URLSearchParams(query)] };
};

const linkFor = (action: string, query: string, scope: SearchScope) => {
  const { path, extras } = splitAction(action);
  const params = new URLSearchParams(extras);
  params.set('q', query);
  if (scope !== 'all') params.set('kind', scope);
  return `${path}?${params.toString()}`;
};

function SearchForm({ query, action, scope, owner }: {
  query: string; action: string; scope: SearchScope; owner: boolean;
}) {
  const { path, extras } = splitAction(action);
  return <form action={path} method="get" className="search-form" role="search">
    {extras.map(([key, value]) => <input type="hidden" name={key} value={value} key={key} />)}
    <div className="search-controls">
      <div className="search-box">
        <Search size={18} aria-hidden />
        <input data-desk-search name="q" type="search" defaultValue={query} maxLength={80}
          placeholder="Search a name, room, or record" aria-label="Search the Desk" />
        <button className="button">Search</button>
      </div>
      <label className="search-scope">Search in
        <select name="kind" defaultValue={scope}>
          <option value="all">All accessible records</option>
          {visibleSearchKinds(owner).map((kind) => <option value={kind} key={kind}>{searchKindLabels[kind]}</option>)}
        </select>
      </label>
    </div>
  </form>;
}

export function SearchView({ groups, query, owner, unavailable, action = '/search', scope = 'all', viewer = 'sample' }: {
  groups: SearchGroup[]; query: string; owner: boolean; unavailable?: boolean; action?: string;
  scope?: SearchScope; viewer?: string;
}) {
  const key = `${viewer}:${owner ? 'owner' : 'staff'}:${action}`;
  const [recent, setRecent] = useState<{ scope: string; items: RecentItem[] } | null>(null);
  const recentItems = recent?.scope === key ? recent.items.filter((item) => visibleSearchKinds(owner).includes(item.kind)) : [];
  const total = groups.reduce((sum, group) => sum + group.items.length, 0);
  useEffect(() => {
    // The old global history put client titles on disk across accounts. Do not import it.
    try { localStorage.removeItem(recentSearchKey); } catch { /* private mode */ }
    if (tabRecent?.scope !== key) tabRecent = { scope: key, items: [] };
    setRecent(tabRecent);
  }, [key]);

  const remember = (item: SearchResult) => {
    const next = addRecent(recentItems, {
      id: item.id, kind: item.kind, title: item.title, detail: item.detail, href: item.href, at: item.at
    });
    tabRecent = { scope: key, items: next };
    setRecent(tabRecent);
  };

  return <>
    <header className="page-heading search-head">
      <div>
        <p className="eyebrow">The whole Desk</p>
        <h1>Search<span className="period" aria-hidden="true" /></h1>
        <p>Find a customer, project, message, quote, knowledge page or file in one place. Press <kbd>Ctrl</kbd> or <kbd>⌘</kbd> + <kbd>K</kbd> to focus search.</p>
      </div>
    </header>
    <section className="panel search-panel">
      <div className="panel-heading">
        <div><p className="eyebrow">Look anywhere</p><h2>What are you looking for?</h2></div>
        <Search size={19} strokeWidth={1.5} aria-hidden />
      </div>
      <div className="project-card-body">
        <SearchForm key={`${query}:${scope}`} query={query} action={action} scope={scope} owner={owner} />
        <div className="search-examples">
          <span>Try</span>
          {searchExamples.map((example) => <Link className="search-example" href={linkFor(action, example, scope)} key={example}>{example}</Link>)}
        </div>
        {!owner && <p className="search-note">Money and customer care stay private to the owner. This search shows work, projects, enquiries, knowledge, templates and files.</p>}
      </div>
    </section>

    {unavailable && <p role="alert" className="notice">Some records could not be loaded. Try a refresh, or search a different word.</p>}

    {query.trim() ? <section className="search-summary" aria-live="polite">
      <div>
        <p className="eyebrow">Results</p>
        <h2>{total ? `${total} ${total === 1 ? 'match' : 'matches'} for “${query.trim()}”` : `Nothing matched “${query.trim()}”`}</h2>
        <p>{total ? 'Open a result to see the full record. Choose the result you want.' : 'Try a shorter word, a first name, or a room. Check the spelling if you are not sure.'}</p>
      </div>
      {total > 0 && <span className="search-total">{total}</span>}
    </section> : recentItems.length ? <section className="panel search-group" aria-labelledby="search-recent">
      <div className="panel-heading">
        <div><p className="eyebrow">Recent</p><h2 id="search-recent">Where you were</h2></div>
        <Sparkles size={19} strokeWidth={1.5} aria-hidden />
      </div>
      <div className="search-results">
        {recentItems.map((item) => <Link className="search-result" href={item.href} key={item.id}>
          <span className="search-kind">{searchKindSingular[item.kind]}</span>
          <span className="search-result-copy"><strong>{item.title}</strong><small>{item.detail}</small></span>
          <ArrowRight size={15} aria-hidden />
        </Link>)}
      </div>
    </section> : <section className="search-empty">
      <span className="search-empty-icon"><Sparkles size={20} aria-hidden /></span>
      <div><h2>Start with one word.</h2><p>A first name, a room, “quote” or “window seat” will find the records that mention it. Your recent results appear here.</p></div>
    </section>}

    {groups.length > 0 && <div className="search-groups">
      {searchKindOrder.filter((kind) => groups.some((group) => group.kind === kind)).map((kind) => {
        const group = groups.find((item) => item.kind === kind)!;
        const Icon = kindIcons[kind];
        return <section className="panel search-group" aria-labelledby={`search-${kind}`} key={kind}>
          <div className="panel-heading">
            <div><p className="eyebrow">{group.label}</p><h2 id={`search-${kind}`}>{group.label}: {group.items.length} {group.items.length === 1 ? 'match' : 'matches'}</h2></div>
            <Icon size={19} strokeWidth={1.5} aria-hidden />
          </div>
          <div className="search-results">
            {group.items.map((item) => <Link className="search-result" href={item.href} key={item.id} onClick={() => remember(item)}>
              <span className="search-kind">{searchKindSingular[kind]}</span>
              <span className="search-result-copy">
                <strong>{item.title}</strong>
                <small>{item.detail}</small>
              </span>
              {item.at && <time dateTime={item.at}>{dateText(item.at)}</time>}
              <ArrowRight size={15} aria-hidden />
            </Link>)}
          </div>
        </section>;
      })}
    </div>}

    <p className="search-note search-footnote"><Search size={14} aria-hidden /> Search reads the records you already have. It does not change anything.</p>
  </>;
}

export type { SearchKind };
