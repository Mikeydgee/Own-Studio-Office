'use client';

import type { MouseEvent } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import {
  DAYBOOK_NEEDS, DAYBOOK_PROJECTS, DAYBOOK_UPCOMING, DAYBOOK_WEEK,
  type Need, type NeedOutcome, type Resolution
} from './data';
import { daybookHref, normalizeRoute, type DaybookRoute } from './routes';
import { ReviewPanel } from './review';
import { isPlainClick, TinyBar } from './ui';

export function TodayView({ resolved, drafts, selectedId, onSelect, onDraft, onResolve, onUndo, onOpenWork, onNavigate }: {
  resolved: Record<string, Resolution>;
  drafts: Record<string, string>;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onDraft: (id: string, value: string) => void;
  onResolve: (id: string, outcome: NeedOutcome, note?: string) => void;
  onUndo: (id: string) => void;
  onOpenWork: (id: string) => void;
  onNavigate: (patch: Partial<DaybookRoute>) => void;
}) {
  const openNeeds = DAYBOOK_NEEDS.filter((need) => !resolved[need.id]);
  const handledNeeds = DAYBOOK_NEEDS.filter((need) => Boolean(resolved[need.id]));
  const selectedNeed = DAYBOOK_NEEDS.find((need) => need.id === selectedId) ?? openNeeds[0] ?? handledNeeds[0] ?? DAYBOOK_NEEDS[0];
  const selectedResolution = selectedNeed ? resolved[selectedNeed.id] : undefined;
  const nextNeed = openNeeds.find((need) => need.id !== selectedNeed?.id);
  const featured = DAYBOOK_PROJECTS[0];

  const selectNeed = (id: string) => {
    onSelect(id);
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 980px)').matches) {
      window.setTimeout(() => {
        document.getElementById('today-review')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 40);
    }
  };

  const renderRow = (need: Need) => {
    const resolution = resolved[need.id];
    const rank = DAYBOOK_NEEDS.findIndex((entry) => entry.id === need.id) + 1;
    const selected = selectedNeed?.id === need.id;
    const resolvedLabel = resolution
      ? resolution.outcome === 'approved' ? (need.approveTitle ?? 'Approved and queued') : (need.changesTitle ?? 'Changes requested')
      : null;
    return <button
      key={need.id}
      type="button"
      className="db-need-row"
      data-selected={selected || undefined}
      data-resolved={resolution?.outcome}
      aria-current={selected ? 'true' : undefined}
      onClick={() => selectNeed(need.id)}
    >
      <span className="db-rank" aria-hidden="true">
        {resolution ? <Check size={15} strokeWidth={2} /> : String(rank).padStart(2, '0')}
      </span>
      <span className="db-need-body">
        <span className="db-need-kind">{need.kindLabel}<span aria-hidden="true"> · </span>{need.context}</span>
        <span className="db-need-title">{need.title}</span>
        <span className="db-need-meta">{resolvedLabel ?? need.meta}</span>
      </span>
      <span className="db-need-arrow" aria-hidden="true"><ArrowRight size={16} /></span>
    </button>;
  };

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

  return <div className="db-today">
    <header className="db-today-head">
      <div>
        <p className="db-eyebrow">Friday 11 December · Nottingham</p>
        <h1>Good morning, John<span className="db-period" aria-hidden="true" /></h1>
        <p className="db-lede">A clear view of what needs you, what is moving, and what comes next.</p>
      </div>
      <nav className="db-head-links" aria-label="Today pages">
        <a {...linkTo({ view: 'brief', tab: '', item: null })}>Weekly brief</a>
        <a {...linkTo({ view: 'approvals', tab: '', item: null })}>Approvals</a>
      </nav>
    </header>

    <section className="db-needs" aria-labelledby="needs-title">
      <div className="db-needs-head">
        <div className="db-needs-title">
          <h2 id="needs-title">Needs you</h2>
          <span className="db-count" aria-label={`${openNeeds.length} waiting`}>{openNeeds.length}</span>
        </div>
        <p className="db-needs-hint">In the order they matter.</p>
      </div>

      <div className="db-needs-grid">
        <div className="db-needs-list">
          {openNeeds.map(renderRow)}

          {openNeeds.length === 0 && <div className="db-needs-empty">
            <p className="db-needs-empty-title">You are clear for now.</p>
            <p>Nothing else is waiting for your decision today. New work will appear here as soon as it needs you.</p>
            <a {...linkTo({ view: 'work', tab: 'progress', item: null })}>See what is moving <ArrowRight size={14} aria-hidden="true" /></a>
          </div>}

          {handledNeeds.length > 0 && <>
            <p className="db-needs-divider">Handled today</p>
            {handledNeeds.map(renderRow)}
          </>}
        </div>

        <aside className="db-today-review" id="today-review" aria-label="Selected need">
          {selectedNeed && <ReviewPanel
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
          />}
        </aside>
      </div>
    </section>

    <section className="db-studio-strip" aria-labelledby="in-studio-title">
      <figure className="db-feature">
        <img src={featured.image} alt={featured.imageAlt} loading="lazy" />
        <figcaption>
          <p className="db-eyebrow">In the studio · {featured.location}</p>
          <h3>{featured.title}</h3>
          <p>{featured.stageLabel} · {featured.progress}% complete</p>
        </figcaption>
      </figure>
      <div className="db-studio-copy">
        <div className="db-section-head">
          <h2 id="in-studio-title">In the studio<span className="db-period" aria-hidden="true" /></h2>
          <a {...linkTo({ view: 'projects', tab: 'all', item: featured.id })}>All projects <ArrowRight size={14} aria-hidden="true" /></a>
        </div>
        <p className="db-section-lede">Three jobs are moving today. Here is where each one stands.</p>
        <ul className="db-project-rows">
          {DAYBOOK_PROJECTS.map((project) => <li key={project.id}>
            <button type="button" className="db-project-row" onClick={() => onNavigate({ view: 'projects', tab: 'all', item: project.id })}>
              <span className="db-project-row-copy">
                <strong>{project.title}</strong>
                <small>{project.clientName} · {project.stageLabel}</small>
              </span>
              <span className="db-project-row-bar">
                <TinyBar value={project.progress} tone={project.id === featured.id ? 'clay' : 'ink'} label={`${project.progress}% complete`} />
                <small>{project.progress}%</small>
              </span>
              <ArrowRight size={15} aria-hidden="true" />
            </button>
          </li>)}
        </ul>
        <p className="db-studio-note">Next studio milestone: the lighting and joinery samples are due for review on Wednesday.</p>
      </div>
    </section>

    <section className="db-quiet-grid" aria-label="Looking ahead">
      <div className="db-quiet-col">
        <div className="db-section-head">
          <h2>Next<span className="db-period" aria-hidden="true" /></h2>
          <span className="db-section-aside">After today</span>
        </div>
        <ul className="db-next-list">
          {DAYBOOK_UPCOMING.map((item) => <li key={`${item.day}-${item.date}`}>
            <span className="db-next-date"><strong>{item.day}</strong><span>{item.date}</span></span>
            <span className="db-next-copy"><strong>{item.title}</strong><small>{item.meta}</small></span>
          </li>)}
        </ul>
      </div>
      <div className="db-quiet-col">
        <div className="db-section-head">
          <h2>This week<span className="db-period" aria-hidden="true" /></h2>
          <a {...linkTo({ view: 'brief', tab: '', item: null })}>Weekly brief <ArrowRight size={14} aria-hidden="true" /></a>
        </div>
        <dl className="db-week-stats">
          {DAYBOOK_WEEK.stats.map((stat) => <div key={stat.label}>
            <dt>{stat.label}</dt>
            <dd>{stat.value}</dd>
          </div>)}
        </dl>
        <ul className="db-week-notes">
          {DAYBOOK_WEEK.moved.slice(0, 2).map((item) => <li key={item.title}>
            <strong>{item.title}</strong>
            <p>{item.detail}</p>
          </li>)}
          <li>
            <span className="db-label">Focus next week</span>
            <p>{DAYBOOK_WEEK.focus}</p>
          </li>
        </ul>
        <p className="db-week-foot">
          <a {...linkTo({ view: 'approvals', tab: '', item: null })}>Open approvals <ArrowRight size={14} aria-hidden="true" /></a>
        </p>
      </div>
    </section>
  </div>;
}
