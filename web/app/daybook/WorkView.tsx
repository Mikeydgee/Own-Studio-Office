'use client';

import { ArrowRight } from 'lucide-react';
import {
  DAYBOOK_CAPACITY, DAYBOOK_EXTRA_WORK, DAYBOOK_HANDOFFS, DAYBOOK_NEEDS, DAYBOOK_OFFICE,
  type ExtraWork, type Need, type NeedOutcome, type Resolution
} from './data';
import { ExtraWorkPanel, ReviewPanel } from './review';
import { Avatar, PageHead, SectionTabs, TinyBar } from './ui';

type QueueFilter = 'needs' | 'progress' | 'done';
type Entry = { type: 'need'; need: Need } | { type: 'extra'; work: ExtraWork };

export function WorkView({ tab, item, resolved, drafts, onTab, onSelect, onDraft, onResolve, onUndo, onOpenLink, onOpenWorkItem }: {
  tab: string;
  item: string | null;
  resolved: Record<string, Resolution>;
  drafts: Record<string, string>;
  onTab: (tab: string) => void;
  onSelect: (id: string) => void;
  onDraft: (id: string, value: string) => void;
  onResolve: (id: string, outcome: NeedOutcome, note?: string) => void;
  onUndo: (id: string) => void;
  onOpenLink: (link: { view: string; tab?: string; item?: string }) => void;
  onOpenWorkItem: (id: string) => void;
}) {
  const openNeeds = DAYBOOK_NEEDS.filter((need) => !resolved[need.id]);
  const handledNeeds = DAYBOOK_NEEDS.filter((need) => Boolean(resolved[need.id]));
  const progressWorks = DAYBOOK_EXTRA_WORK.filter((work) => work.status !== 'done');
  const doneWorks = DAYBOOK_EXTRA_WORK.filter((work) => work.status === 'done');
  const needsEntries: Entry[] = openNeeds.map((need) => ({ type: 'need', need }));
  const progressEntries: Entry[] = progressWorks.map((work) => ({ type: 'extra', work }));
  const doneEntries: Entry[] = [
    ...handledNeeds.map((need): Entry => ({ type: 'need', need })),
    ...doneWorks.map((work): Entry => ({ type: 'extra', work }))
  ];
  const groupEntries: Record<QueueFilter, Entry[]> = { needs: needsEntries, progress: progressEntries, done: doneEntries };
  const allEntries: Entry[] = [...needsEntries, ...progressEntries, ...doneEntries];
  const groupOf = (id: string): QueueFilter => {
    if (needsEntries.some((entry) => (entry.type === 'need' ? entry.need.id : entry.work.id) === id)) return 'needs';
    if (progressEntries.some((entry) => (entry.type === 'need' ? entry.need.id : entry.work.id) === id)) return 'progress';
    return 'done';
  };
  const selectedEntry = allEntries.find((entry) => (entry.type === 'need' ? entry.need.id : entry.work.id) === item)
    ?? needsEntries[0] ?? progressEntries[0] ?? doneEntries[0];
  const selectedId = selectedEntry ? (selectedEntry.type === 'need' ? selectedEntry.need.id : selectedEntry.work.id) : null;
  const activeFilter: QueueFilter = selectedId ? groupOf(selectedId) : 'needs';
  const selectedNeed = selectedEntry?.type === 'need' ? selectedEntry.need : null;
  const selectedWork = selectedEntry?.type === 'extra' ? selectedEntry.work : null;
  const resolution = selectedNeed ? resolved[selectedNeed.id] : undefined;
  const nextNeed = openNeeds.find((need) => need.id !== selectedNeed?.id);
  const nextMove = nextNeed ?? progressWorks[0];

  const selectRow = (id: string) => {
    onSelect(id);
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 980px)').matches) {
      window.setTimeout(() => {
        document.getElementById('work-review')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 40);
    }
  };

  const filterButtons: { id: QueueFilter; label: string }[] = [
    { id: 'needs', label: 'Needs you' },
    { id: 'progress', label: 'In progress' },
    { id: 'done', label: 'Done' }
  ];

  return <div className="db-work">
    <PageHead eyebrow="Studio work" title="Work" lede="Decisions, drafts and the jobs in motion." />
    <SectionTabs view="work" active={tab} onChange={onTab} />

    {tab === 'queue' && <div className="db-work-grid">
      <section className="db-work-list" aria-label="Work queue">
        <div className="db-work-filters" role="group" aria-label="Filter work">
          {filterButtons.map((button) => {
            const first = groupEntries[button.id][0];
            const firstId = first ? (first.type === 'need' ? first.need.id : first.work.id) : null;
            return <button
              key={button.id}
              type="button"
              className="db-filter-btn"
              aria-pressed={activeFilter === button.id}
              disabled={!firstId}
              onClick={() => { if (firstId) selectRow(firstId); }}
            >
              {button.label}
              {button.id === 'needs' && <span className="db-count db-count--small" aria-label={`${openNeeds.length} waiting`}>{openNeeds.length}</span>}
            </button>;
          })}
        </div>

        <ul className="db-work-rows">
          {groupEntries[activeFilter].map((entry) => {
            const id = entry.type === 'need' ? entry.need.id : entry.work.id;
            const selected = id === selectedId;
            const kind = entry.type === 'need' ? entry.need.kindLabel : entry.work.kindLabel;
            const context = entry.type === 'need' ? entry.need.context : entry.work.context;
            const title = entry.type === 'need' ? entry.need.title : entry.work.title;
            const byline = entry.type === 'need'
              ? `${entry.need.owner} · ${entry.need.due}`
              : `${entry.work.owner} · ${entry.work.due}`;
            let pillTone = 'attention';
            let pillLabel = 'Needs you';
            if (entry.type === 'need') {
              const outcome = resolved[entry.need.id]?.outcome;
              if (outcome === 'approved') { pillTone = 'done'; pillLabel = entry.need.approveTitle ?? 'Approved'; }
              if (outcome === 'changes') { pillTone = 'attention'; pillLabel = entry.need.changesTitle ?? 'Changes requested'; }
            } else if (entry.work.status === 'done') { pillTone = 'done'; pillLabel = entry.work.statusLabel; }
            else if (entry.work.status === 'queued') { pillTone = 'quiet'; pillLabel = entry.work.statusLabel; }
            else { pillTone = 'progress'; pillLabel = entry.work.statusLabel; }
            return <li key={id}>
              <button
                type="button"
                className="db-work-row"
                data-selected={selected || undefined}
                aria-current={selected ? 'true' : undefined}
                onClick={() => selectRow(id)}
              >
                <span className="db-work-row-main">
                  <span className="db-need-kind">{kind}<span aria-hidden="true"> · </span>{context}</span>
                  <strong>{title}</strong>
                  <small>{byline}</small>
                </span>
                <span className="db-pill" data-tone={pillTone}>{pillLabel}</span>
                <ArrowRight size={15} aria-hidden="true" />
              </button>
            </li>;
          })}
        </ul>
        {groupEntries[activeFilter].length === 0 && <p className="db-empty">Nothing in this view.</p>}
      </section>

      <aside className="db-work-review" id="work-review" aria-label="Work review">
        {selectedNeed && <ReviewPanel
          key={`work-${selectedNeed.id}`}
          need={selectedNeed}
          variant="work"
          draft={drafts[selectedNeed.id] ?? selectedNeed.draft}
          onDraft={(value) => onDraft(selectedNeed.id, value)}
          resolution={resolution}
          onResolve={(outcome, note) => onResolve(selectedNeed.id, outcome, note)}
          onUndo={() => onUndo(selectedNeed.id)}
          onNext={resolution && nextMove ? () => selectRow(nextMove.id) : undefined}
          nextLabel={resolution && nextMove ? (nextNeed ? 'Next need' : 'See what is moving') : undefined}
        />}
        {selectedWork && <ExtraWorkPanel
          key={`work-${selectedWork.id}`}
          work={selectedWork}
          onOpenLink={selectedWork.link ? () => onOpenLink(selectedWork.link!) : undefined}
        />}
        {!selectedEntry && <div className="db-panel db-review-card db-empty-card">
          <p className="db-needs-empty-title">Nothing else needs you.</p>
          <p>New decisions and drafts will appear here as soon as they are ready.</p>
        </div>}
      </aside>
    </div>}

    {tab === 'office' && <section className="db-list-section" aria-labelledby="office-title">
      <div className="db-section-head">
        <h2 id="office-title">In the office<span className="db-period" aria-hidden="true" /></h2>
        <button type="button" className="db-link" onClick={() => onOpenWorkItem(progressWorks[0]?.id ?? 'need-brief')}>
          Open work in progress <ArrowRight size={14} aria-hidden="true" />
        </button>
      </div>
      <p className="db-section-lede">Who is doing what today, and where someone is waiting on a reply.</p>
      <ul className="db-office-list">
        {DAYBOOK_OFFICE.map((person) => <li key={person.name} className="db-office-row">
          <Avatar name={person.name} />
          <span className="db-office-who">
            <strong>{person.name}</strong>
            <small>{person.role}</small>
          </span>
          <span className="db-office-focus">{person.focus}</span>
          <span className="db-pill" data-tone={person.tone === 'active' ? 'progress' : person.tone === 'done' ? 'done' : 'quiet'}>{person.status}</span>
        </li>)}
      </ul>
    </section>}

    {tab === 'handoffs' && <section className="db-list-section" aria-labelledby="handoffs-title">
      <div className="db-section-head">
        <h2 id="handoffs-title">Handoffs<span className="db-period" aria-hidden="true" /></h2>
        <span className="db-section-aside">Bedroom brief · ED-024</span>
      </div>
      <p className="db-section-lede">How one piece of work moves between the team, and where it waits for a person.</p>
      <ol className="db-handoff-list">
        {DAYBOOK_HANDOFFS.map((handoff, index) => <li key={handoff.id} className="db-handoff-row">
          <span className="db-handoff-step" aria-hidden="true">{index + 1}</span>
          <div className="db-handoff-main">
            <p className="db-handoff-route"><strong>{handoff.from}</strong><ArrowRight size={13} aria-hidden="true" /><strong>{handoff.to}</strong><span>{handoff.when}</span></p>
            <h3>{handoff.title}</h3>
            <p>{handoff.detail}</p>
          </div>
          <div className="db-handoff-side">
            <span className="db-pill" data-tone={handoff.status === 'done' ? 'done' : handoff.status === 'active' ? 'progress' : 'quiet'}>{handoff.label}</span>
            {handoff.status !== 'done' && <button type="button" className="db-link" onClick={() => onOpenWorkItem('need-brief')}>Open brief <ArrowRight size={14} aria-hidden="true" /></button>}
          </div>
        </li>)}
      </ol>
    </section>}

    {tab === 'capacity' && <section className="db-list-section" aria-labelledby="capacity-title">
      <div className="db-section-head">
        <h2 id="capacity-title">Capacity<span className="db-period" aria-hidden="true" /></h2>
        <span className="db-section-aside">Next two weeks</span>
      </div>
      <p className="db-section-lede">A simple guide to who has room for new work and who is close to full.</p>
      <div className="db-capacity-table">
        <div className="db-capacity-row db-capacity-head" aria-hidden="true">
          <span>Person</span><span>This week</span><span>Next week</span><span>Outlook</span>
        </div>
        {DAYBOOK_CAPACITY.map((person) => <div key={person.name} className="db-capacity-row">
          <span className="db-capacity-who"><strong>{person.name}</strong><small>{person.role}</small></span>
          <span className="db-capacity-bar"><TinyBar value={person.thisWeek} tone={person.thisWeek >= 90 ? 'clay' : 'ink'} label={`${person.thisWeek}% booked this week`} /><small>{person.thisWeek}%</small></span>
          <span className="db-capacity-bar"><TinyBar value={person.nextWeek} tone={person.nextWeek >= 90 ? 'clay' : 'ink'} label={`${person.nextWeek}% booked next week`} /><small>{person.nextWeek}%</small></span>
          <span className="db-pill" data-tone={person.thisWeek >= 90 ? 'attention' : person.nextWeek <= 50 ? 'done' : 'quiet'}>{person.note}</span>
        </div>)}
      </div>
    </section>}
  </div>;
}
