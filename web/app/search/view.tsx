import Link from 'next/link';
import {
  ArrowRight, BriefcaseBusiness, ClipboardList, Inbox, MessageCircleQuestion, Search, Send, Sparkles, TrendingUp
} from 'lucide-react';
import { searchExamples, searchKindLabels, type SearchGroup, type SearchKind } from '../../lib/search';

const kindIcons = {
  task: ClipboardList,
  project: BriefcaseBusiness,
  enquiry: Inbox,
  question: MessageCircleQuestion,
  followup: Send,
  lead: TrendingUp
} as const;

const kindOrder = Object.keys(searchKindLabels) as SearchKind[];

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

const linkFor = (action: string, query: string) => {
  const { path, extras } = splitAction(action);
  const params = new URLSearchParams(extras);
  params.set('q', query);
  return `${path}?${params.toString()}`;
};

function SearchForm({ query, action }: { query: string; action: string }) {
  const { path, extras } = splitAction(action);
  return <form action={path} method="get" className="search-form" role="search">
    {extras.map(([key, value]) => <input type="hidden" name={key} value={value} key={key} />)}
    <label className="search-box">
      <Search size={18} aria-hidden />
      <input name="q" type="search" defaultValue={query} maxLength={80} placeholder="A name, a room, a word from a message" aria-label="Search the Desk" />
      <button className="button">Search</button>
    </label>
  </form>;
}

export function SearchView({ groups, query, owner, unavailable, action = '/search' }: {
  groups: SearchGroup[]; query: string; owner: boolean; unavailable?: boolean; action?: string;
}) {
  const total = groups.reduce((sum, group) => sum + group.items.length, 0);
  return <>
    <header className="page-heading search-head">
      <div>
        <p className="eyebrow">The whole Desk</p>
        <h1>Search<span className="period">.</span></h1>
        <p>Find a customer, project or message. Search names, rooms, briefs, questions and notes in one place.</p>
      </div>
    </header>
    <section className="panel search-panel">
      <div className="panel-heading">
        <div><p className="eyebrow">Look anywhere</p><h2>What are you looking for?</h2></div>
        <Search size={19} strokeWidth={1.5} aria-hidden />
      </div>
      <div className="project-card-body">
        <SearchForm query={query} action={action} />
        <div className="search-examples">
          <span>Try</span>
          {searchExamples.map((example) => <Link className="search-example" href={linkFor(action, example)} key={example}>{example}</Link>)}
        </div>
        {!owner && <p className="search-note">Finance and commercial records stay private to the owner. This search shows work, projects and website enquiries.</p>}
      </div>
    </section>

    {unavailable && <p role="alert" className="notice">Some records could not be loaded. Try a refresh, or search a different word.</p>}

    {query.trim() ? <section className="search-summary" aria-live="polite">
      <div>
        <p className="eyebrow">Results</p>
        <h2>{total ? `${total} ${total === 1 ? 'match' : 'matches'} for “${query.trim()}”` : `Nothing matched “${query.trim()}”`}</h2>
        <p>{total ? 'Open a result to see the full record.' : 'Try a shorter word, a first name, or a room. Check the spelling if you are not sure.'}</p>
      </div>
      {total > 0 && <span className="search-total">{total}</span>}
    </section> : <section className="search-empty">
      <span className="search-empty-icon"><Sparkles size={20} aria-hidden /></span>
      <div><h2>Start with one word.</h2><p>A first name, a room, “quote” or “window seat” will find the records that mention it.</p></div>
    </section>}

    {groups.length > 0 && <div className="search-groups">
      {kindOrder.filter((kind) => groups.some((group) => group.kind === kind)).map((kind) => {
        const group = groups.find((item) => item.kind === kind)!;
        const Icon = kindIcons[kind];
        return <section className="panel search-group" aria-labelledby={`search-${kind}`} key={kind}>
          <div className="panel-heading">
            <div><p className="eyebrow">{group.label}</p><h2 id={`search-${kind}`}>{group.items.length} {group.items.length === 1 ? 'match' : 'matches'}</h2></div>
            <Icon size={19} strokeWidth={1.5} aria-hidden />
          </div>
          <div className="search-results">
            {group.items.map((item) => <Link className="search-result" href={item.href} key={item.id}>
              <span className="search-kind">{group.label.replace(/s$/, '')}</span>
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
