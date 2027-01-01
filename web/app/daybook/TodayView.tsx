'use client';

import { useState, type MouseEvent } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import {
  DAYBOOK_NEEDS, DAYBOOK_PROJECTS, DAYBOOK_UPCOMING, DAYBOOK_WEEK,
  type NeedKind, type NeedOutcome, type Resolution
} from './data';
import { daybookHref, normalizeRoute, type DaybookRoute } from './routes';
import { ReviewPanel } from './review';
import { isPlainClick } from './ui';
import { DeskLanding, type DeskItem, type DeskLane, type DeskTheme } from '../today/DeskLanding';

type LaneId = 'all' | NeedKind;

const LANES: { id: LaneId; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'work', label: 'Work' },
  { id: 'question', label: 'Questions' },
  { id: 'followup', label: 'Follow-ups' },
  { id: 'approval', label: 'Approvals' },
  { id: 'idea', label: 'Ideas' }
];

const pad2 = (value: number) => String(value).padStart(2, '0');

export function TodayView({ resolved, drafts, selectedId, onSelect, onDraft, onResolve, onUndo, onOpenWork, onNavigate, theme, onTheme }: {
  resolved: Record<string, Resolution>;
  drafts: Record<string, string>;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onDraft: (id: string, value: string) => void;
  onResolve: (id: string, outcome: NeedOutcome, note?: string) => void;
  onUndo: (id: string) => void;
  onOpenWork: (id: string) => void;
  onNavigate: (patch: Partial<DaybookRoute>) => void;
  theme: DeskTheme;
  onTheme: (theme: DeskTheme) => void;
}) {
  const [lane, setLane] = useState<LaneId>('all');
  const openNeeds = DAYBOOK_NEEDS.filter((need) => !resolved[need.id]);
  const pool = lane === 'all' ? DAYBOOK_NEEDS : DAYBOOK_NEEDS.filter((need) => need.kind === lane);
  const laneOpen = pool.filter((need) => !resolved[need.id]);
  // Once every decision in the lane is handled, the desk rests: a resolved
  // need can still be reopened from the rail, but with nothing left open the
  // all-clear sheet takes its place.
  const selectedNeed = laneOpen.length === 0
    ? null
    : (selectedId ? pool.find((need) => need.id === selectedId) : undefined) ?? laneOpen[0] ?? null;
  const selectedResolution = selectedNeed ? resolved[selectedNeed.id] : undefined;
  const selectedIndex = selectedNeed ? pool.findIndex((need) => need.id === selectedNeed.id) : -1;
  const nextNeed = selectedNeed
    ? laneOpen.find((need) => need.id !== selectedNeed.id)
    : undefined;
  const previousNeed = selectedNeed && pool.length > 1 && selectedIndex >= 0 ? pool[(selectedIndex - 1 + pool.length) % pool.length] : null;
  const nextInPool = selectedNeed && pool.length > 1 && selectedIndex >= 0 ? pool[(selectedIndex + 1) % pool.length] : null;
  const laneLabel = LANES.find((entry) => entry.id === lane)?.label ?? 'All';

  const todayHref = (item: string | null) => daybookHref(normalizeRoute({ view: 'today', tab: '', item }));

  function changeLane(id: LaneId) {
    setLane(id);
    const nextPool = id === 'all' ? DAYBOOK_NEEDS : DAYBOOK_NEEDS.filter((need) => need.kind === id);
    const pick = nextPool.find((need) => !resolved[need.id]) ?? nextPool[0];
    if (pick && pick.id !== selectedNeed?.id) onSelect(pick.id);
  }

  function move(direction: -1 | 1) {
    if (!selectedNeed || pool.length < 2) return;
    onSelect(pool[(selectedIndex + direction + pool.length) % pool.length].id);
  }

  const items: DeskItem[] = pool.map((need) => {
    const resolution = resolved[need.id];
    const resolvedLabel = resolution
      ? resolution.outcome === 'approved' ? (need.approveTitle ?? 'Approved and queued') : (need.changesTitle ?? 'Changes requested')
      : null;
    return {
      id: need.id,
      href: todayHref(need.id),
      kind: need.kind,
      kindLabel: need.kindLabel,
      title: need.title,
      meta: resolvedLabel ?? need.meta,
      current: selectedNeed?.id === need.id,
      done: Boolean(resolution),
      onSelect: () => onSelect(need.id)
    };
  });

  const lanes: DeskLane[] = LANES.map((entry) => {
    const lanePool = entry.id === 'all' ? DAYBOOK_NEEDS : DAYBOOK_NEEDS.filter((need) => need.kind === entry.id);
    return {
      id: entry.id,
      label: entry.label,
      href: todayHref((lanePool.find((need) => !resolved[need.id]) ?? lanePool[0])?.id ?? null),
      active: lane === entry.id,
      onSelect: () => changeLane(entry.id)
    };
  });

  const linkTo = (patch: Partial<DaybookRoute>) => {
    const target = normalizeRoute(patch);
    return {
      href: daybookHref(target),
      onClick: (event: MouseEvent<HTMLAnchorElement>) => {
        if (!isPlainClick(event)) return;
        event.preventDefault();
        onNavigate(patch);
      }
    };
  };

  const sheet = selectedNeed
    ? <article className="dsk-sheet" id="today-sheet" tabIndex={-1} aria-label="Selected decision">
      <dl className="dsk-titleblock">
        <div><dt>Kind</dt><dd>{selectedNeed.kindLabel}</dd></div>
        <div><dt>Prepared by</dt><dd>{selectedNeed.owner}</dd></div>
        <div><dt>Due</dt><dd>{selectedNeed.due}</dd></div>
        <div><dt>Sheet</dt><dd>{pad2(selectedIndex + 1)} / {pad2(pool.length)}</dd></div>
      </dl>
      <ReviewPanel
        key={`today-${selectedNeed.id}`}
        need={selectedNeed}
        variant="today"
        draft={drafts[selectedNeed.id] ?? selectedNeed.draft}
        onDraft={(value) => onDraft(selectedNeed.id, value)}
        resolution={selectedResolution}
        onResolve={(outcome, note) => onResolve(selectedNeed.id, outcome, note)}
        onUndo={() => onUndo(selectedNeed.id)}
        onOpenWork={() => onOpenWork(selectedNeed.id)}
        onNext={selectedResolution && nextNeed ? () => onSelect(nextNeed.id) : undefined}
        nextLabel={selectedResolution && nextNeed ? 'Next need' : undefined}
        autoFocusNext
      />
    </article>
    : <article className="dsk-sheet dsk-sheet--clear" id="today-sheet" tabIndex={-1} aria-label="Selected decision">
      <span className="dsk-clear-mark" aria-hidden="true"><Check size={24} strokeWidth={1.8} /></span>
      <p className="dsk-kicker">{lane === 'all' ? 'All clear' : `${laneLabel} · Nothing waiting`}</p>
      <h2>{lane === 'all'
        ? <>You’re clear<span className="dsk-dot" aria-hidden="true">.</span></>
        : <>Nothing in this lane<span className="dsk-dot" aria-hidden="true">.</span></>}</h2>
      <p className="dsk-detail">Nothing else is waiting for your decision today. New work will appear here as soon as it needs you.</p>
      <div className="dsk-action-row">
        <a className="dsk-btn dsk-btn--ghost" {...linkTo({ view: 'work', tab: 'progress', item: null })}>See what is moving <ArrowRight size={16} aria-hidden="true" /></a>
        {lane !== 'all' && <button type="button" className="dsk-btn dsk-btn--ghost" onClick={() => changeLane('all')}>Show all decisions</button>}
      </div>
    </article>;

  const studio = <section className="dsk-floor" aria-labelledby="in-studio-title">
    <div className="dsk-floor-head">
      <div>
        <p className="dsk-eyebrow">In the studio</p>
        <h2 id="in-studio-title">The studio floor<span className="dsk-dot" aria-hidden="true">.</span></h2>
      </div>
      <a className="dsk-floor-link" {...linkTo({ view: 'projects', tab: 'all', item: null })}>All projects <ArrowRight size={14} aria-hidden="true" /></a>
    </div>
    <div className="dsk-floor-grid">
      {DAYBOOK_PROJECTS.slice(0, 3).map((project) => <article key={project.id} className="dsk-proj">
        <figure><img src={project.image} alt={project.imageAlt} loading="lazy" /></figure>
        <div className="dsk-proj-body">
          <p className="dsk-proj-kicker">{project.type} · {project.location}</p>
          <h3><a {...linkTo({ view: 'projects', tab: 'all', item: project.id })}>{project.title}</a></h3>
          <p className="dsk-proj-meta">{project.clientName} · {project.stageLabel}</p>
          <div className="dsk-proj-bar">
            <span className="dsk-dim" role="img" aria-label={`${project.progress}% complete`}><i style={{ width: `${project.progress}%` }} /></span>
            <em>{project.progress}%</em>
          </div>
        </div>
      </article>)}
    </div>
    <div className="dsk-floor-cols">
      <div className="dsk-next">
        <h3>Next<span className="dsk-dot" aria-hidden="true">.</span></h3>
        <ol>
          {DAYBOOK_UPCOMING.map((item) => <li key={`${item.day}-${item.date}`}>
            <span className="dsk-next-date"><strong>{item.day}</strong>{item.date}</span>
            <span className="dsk-next-copy"><strong>{item.title}</strong><small>{item.meta}</small></span>
          </li>)}
        </ol>
      </div>
      <div className="dsk-week">
        <h3>This week<span className="dsk-dot" aria-hidden="true">.</span></h3>
        <dl className="db-week-stats">
          {DAYBOOK_WEEK.stats.map((stat) => <div key={stat.label}>
            <dt>{stat.label}</dt>
            <dd>{stat.value}</dd>
          </div>)}
        </dl>
        <ul className="dsk-moved">
          {DAYBOOK_WEEK.moved.slice(0, 2).map((item) => <li key={item.title}>
            <strong>{item.title}</strong>
            <p>{item.detail}</p>
          </li>)}
          <li>
            <span className="db-label">Focus next week</span>
            <p>{DAYBOOK_WEEK.focus}</p>
          </li>
        </ul>
        <p className="dsk-week-foot">
          <a {...linkTo({ view: 'brief', tab: '', item: null })}>Weekly brief <ArrowRight size={14} aria-hidden="true" /></a>
          <a {...linkTo({ view: 'approvals', tab: '', item: null })}>Open approvals <ArrowRight size={14} aria-hidden="true" /></a>
        </p>
      </div>
    </div>
  </section>;

  return <DeskLanding
    theme={theme}
    persistTheme={false}
    onThemeChange={onTheme}
    dateLine="Friday 11 December · Nottingham"
    greeting="Good morning, John"
    lede="One thing at a time. Here is what needs you first."
    headLinks={<nav className="db-head-links" aria-label="Today pages">
      <a {...linkTo({ view: 'brief', tab: '', item: null })}>Weekly brief</a>
      <a {...linkTo({ view: 'approvals', tab: '', item: null })}>Approvals</a>
    </nav>}
    stats={[
      { label: 'Waiting', value: String(openNeeds.length) },
      { label: 'Moving', value: String(DAYBOOK_PROJECTS.length) },
      { label: 'Ahead', value: String(DAYBOOK_UPCOMING.length) }
    ]}
    lanes={lanes}
    waiting={openNeeds.length}
    items={items}
    railEmpty={lane === 'all' ? 'Nothing is waiting for you.' : `No ${laneLabel.toLowerCase()} decisions are waiting.`}
    progressText={selectedNeed
      ? `Decision ${selectedIndex + 1} of ${pool.length} · ${laneOpen.length} waiting`
      : lane === 'all' ? 'All clear · 0 waiting' : `${laneLabel} · 0 waiting`}
    prevHref={previousNeed ? todayHref(previousNeed.id) : null}
    nextHref={nextInPool ? todayHref(nextInPool.id) : null}
    onMove={move}
    sheet={sheet}
    studioSummary={`${DAYBOOK_PROJECTS.length} projects moving · ${DAYBOOK_UPCOMING.length} things ahead · ${openNeeds.length} waiting`}
    studio={studio}
  />;
}
