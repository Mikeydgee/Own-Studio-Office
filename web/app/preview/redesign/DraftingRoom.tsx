'use client';

import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight, Check, FileText, Folder, House, Lamp, Moon, PenLine, PoundSterling,
  Search, Sun, Undo2, Users, X
} from 'lucide-react';
import { AutoTextarea } from './AutoTextarea';
import {
  DAYBOOK_NEEDS, DAYBOOK_PROJECTS, DAYBOOK_UPCOMING, DAYBOOK_WEEK,
  outcomeLabel, pad2, rankOf, TOTAL_NEEDS, useDesk, useHotkeys, type NeedKind
} from './desk';

type FilterId = 'all' | NeedKind;

const FILTERS: { id: FilterId; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'work', label: 'Work' },
  { id: 'question', label: 'Questions' },
  { id: 'followup', label: 'Follow-ups' },
  { id: 'approval', label: 'Approvals' },
  { id: 'idea', label: 'Ideas' }
];

const NAV = [
  { label: 'Desk', icon: House, active: true },
  { label: 'Work', icon: FileText },
  { label: 'Projects', icon: Folder },
  { label: 'Clients', icon: Users },
  { label: 'Money', icon: PoundSterling },
  { label: 'Studio', icon: Lamp }
];
const hold = (event: { preventDefault: () => void }) => event.preventDefault();

export function DraftingRoom() {
  const desk = useDesk();
  const { selected, resolution, openNeeds, handledNeeds, draft } = desk;
  const [mode, setMode] = useState<'idle' | 'changes'>('idle');
  const [note, setNote] = useState('');
  const [filter, setFilter] = useState<FilterId>('all');
  const [theme, setTheme] = useState<'evening' | 'day'>('evening');
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const firstName = selected.owner.split(' ')[0];
  const filtered = filter === 'all' ? DAYBOOK_NEEDS : DAYBOOK_NEEDS.filter((need) => need.kind === filter);

  useEffect(() => {
    setMode('idle');
    setNote('');
  }, [selected.id]);

  useEffect(() => {
    if (mode === 'changes') noteRef.current?.focus();
  }, [mode]);

  useEffect(() => {
    if (resolution) nextRef.current?.focus();
  }, [resolution]);

  function cancelChanges() {
    setMode('idle');
    setNote('');
  }

  useHotkeys({
    arrowdown: () => desk.move(1),
    arrowup: () => desk.move(-1),
    a: () => { if (!resolution && draft.trim()) desk.resolve('approved'); },
    c: () => { if (!resolution) setMode('changes'); },
    escape: () => { if (mode === 'changes') cancelChanges(); }
  });

  return <div className="dr" data-mockup="drafting-room" data-mode={theme}>
    <header className="dr-top">
      <div className="dr-top-in">
        <span className="dr-brand">own<span>.</span> <em>Studio Desk</em></span>
        <span className="dr-top-date">Friday 11 December · Nottingham</span>
        <div className="dr-top-tools">
          <span className="dr-search"><Search size={14} aria-hidden="true" /><span>Search or ask Robin</span><kbd>⌘K</kbd></span>
          <button
            type="button"
            className="dr-mode"
            onClick={() => setTheme((value) => value === 'evening' ? 'day' : 'evening')}
            aria-pressed={theme === 'day'}
          >
            {theme === 'evening' ? <Sun size={14} aria-hidden="true" /> : <Moon size={14} aria-hidden="true" />}
            {theme === 'evening' ? 'Day light' : 'Evening'}
          </button>
          <span className="dr-avatar" aria-label="John Neal">JN</span>
        </div>
      </div>
    </header>

    <div className="dr-body">
      <aside className="dr-side" aria-label="Studio Desk">
        <nav className="dr-nav">
          {NAV.map((item) => {
            const Icon = item.icon;
            return <a key={item.label} href="#mockup" onClick={hold} className="dr-nav-item" aria-current={item.active ? 'page' : undefined}>
              <Icon size={16} aria-hidden="true" />
              <span>{item.label}</span>
              {item.label === 'Work' && openNeeds.length > 0 && <em>{openNeeds.length}</em>}
            </a>;
          })}
        </nav>
        <div className="dr-side-card">
          <p className="dr-side-kicker">Robin Banks</p>
          <p className="dr-side-role">Studio Coordinator</p>
          <p>Keeps decisions, drafts and follow-ups in order, then brings them to you.</p>
        </div>
        <p className="dr-sheet-label">Sheet 01 · Desk · Rev. 11.12.26</p>
      </aside>

      <main className="dr-main">
        <header className="dr-mast">
          <div>
            <p className="dr-eyebrow">{theme === 'evening' ? 'Drafting room · Desk' : 'Day light · Desk'}</p>
            <h1>Good morning, John<span>.</span></h1>
          </div>
          <dl className="dr-mast-stats">
            <div><dt>Waiting</dt><dd>{openNeeds.length}</dd></div>
            <div><dt>Moving</dt><dd>3</dd></div>
            <div><dt>Ahead</dt><dd>4</dd></div>
          </dl>
        </header>

        <div className="dr-workspace">
          <section className="dr-ledger" aria-labelledby="dr-ledger-title">
            <div className="dr-ledger-head">
              <h2 id="dr-ledger-title">Needs you<span>.</span></h2>
              <span>{openNeeds.length} waiting</span>
            </div>
            <div className="dr-filters" role="group" aria-label="Filter decisions by type">
              {FILTERS.map((item) => <button
                key={item.id}
                type="button"
                className="dr-chip"
                aria-pressed={filter === item.id}
                onClick={() => setFilter(item.id)}
              >{item.label}</button>)}
            </div>
            <ul className="dr-rows">
              {filtered.map((need) => {
                const done = desk.resolved[need.id];
                const isSelected = selected.id === need.id;
                return <li key={need.id}>
                  <button
                    type="button"
                    className="dr-row"
                    data-selected={isSelected || undefined}
                    data-outcome={done?.outcome}
                    aria-current={isSelected ? 'true' : undefined}
                    onClick={() => desk.select(need.id)}
                  >
                    <span className="dr-row-rank" aria-hidden="true">{done ? <Check size={14} strokeWidth={2.4} /> : pad2(rankOf(need.id))}</span>
                    <span className="dr-row-body">
                      <span className="dr-row-kind">{need.kindLabel} · {need.context}</span>
                      <span className="dr-row-title">{need.title}</span>
                      <span className="dr-row-meta">{done ? outcomeLabel(need, done) : need.meta}</span>
                    </span>
                  </button>
                </li>;
              })}
              {filtered.length === 0 && <li className="dr-empty">Nothing in this lane is waiting for you.</li>}
            </ul>
            <p className="dr-ledger-hint"><kbd>↑</kbd><kbd>↓</kbd> move · <kbd>A</kbd> approve · <kbd>C</kbd> changes</p>
          </section>

          <section className="dr-sheet" aria-label="Selected decision">
            <div className="dr-titleblock">
              {selected.points.map((point) => <div key={point.label}><span>{point.label}</span><strong>{point.value}</strong></div>)}
              <div><span>Due</span><strong>{selected.due}</strong></div>
              <div><span>Prepared by</span><strong>{selected.owner}</strong></div>
              <div><span>Sheet</span><strong>{pad2(rankOf(selected.id))} / {pad2(TOTAL_NEEDS)}</strong></div>
            </div>

            <div className="dr-sheet-head">
              <p className="dr-sheet-kind">{selected.kindLabel} · {selected.context}</p>
              <h3>{selected.title}{!/[.!?]$/.test(selected.title) && <span>.</span>}</h3>
              <p className="dr-why">{selected.reason}</p>
            </div>

            {resolution ? <div className="dr-done">
              <span className="dr-done-mark" aria-hidden="true"><Check size={20} strokeWidth={2} /></span>
              <p className="dr-sheet-kind">{resolution.outcome === 'approved' ? 'Done and moving' : 'Back to the team'}</p>
              <h4>{outcomeLabel(selected, resolution)}<span>.</span></h4>
              <p className="dr-done-text">{resolution.outcome === 'approved' ? selected.approveDone : selected.changesDone}</p>
              {resolution.note && <blockquote>“{resolution.note}”</blockquote>}
              <p className="dr-done-next">{resolution.outcome === 'approved' ? selected.nextApproved : selected.nextChanges}</p>
              <div className="dr-action-row">
                <button type="button" className="dr-btn dr-btn--ghost" onClick={() => desk.undo(selected.id)}><Undo2 size={14} aria-hidden="true" />Undo</button>
                {openNeeds.length > 0 && <button ref={nextRef} type="button" className="dr-btn dr-btn--accent" onClick={() => desk.select(openNeeds[0].id)}>Next need<ArrowRight size={15} aria-hidden="true" /></button>}
              </div>
            </div> : <>
              <div className="dr-grid">
                <div className="dr-spec">
                  <h4>Detail</h4>
                  <p>{selected.detail}</p>
                  <h4>What {firstName} checked</h4>
                  <ol className="dr-checks">
                    {selected.evidence.checks.map((check, index) => <li key={check}>
                      <span aria-hidden="true">{pad2(index + 1)}</span>
                      <p>{check}</p>
                    </li>)}
                  </ol>
                  <p className="dr-received">{selected.evidence.received}</p>
                </div>
                <div className="dr-paper">
                  <div className="dr-paper-head">
                    <label htmlFor="dr-draft">{selected.draftLabel}</label>
                    {selected.recipient && <span>To {selected.recipient}</span>}
                  </div>
                  {selected.subject && <p className="dr-subject"><span>Subject</span>{selected.subject}</p>}
                  <AutoTextarea
                    id="dr-draft"
                    value={draft}
                    onChange={(event) => desk.setDraft(event.target.value)}
                    spellCheck
                  />
                  <p className="dr-hint">{selected.draftHint ?? 'Check the words before you approve.'}</p>
                </div>
              </div>

              <div className="dr-actions">
                {mode === 'changes' ? <form className="dr-changes" onSubmit={(event) => {
                  event.preventDefault();
                  desk.resolve('changes', note.trim() || undefined);
                  cancelChanges();
                }}>
                  <label htmlFor="dr-note">{selected.changesPrompt}</label>
                  <textarea id="dr-note" ref={noteRef} rows={2} value={note} onChange={(event) => setNote(event.target.value)} />
                  <div className="dr-action-row">
                    <button type="submit" className="dr-btn dr-btn--accent">{selected.changesSubmitLabel ?? 'Send back'}</button>
                    <button type="button" className="dr-btn dr-btn--ghost" onClick={cancelChanges}>Cancel</button>
                  </div>
                </form> : <div className="dr-action-row">
                  <button type="button" className="dr-btn dr-btn--accent" onClick={() => desk.resolve('approved')} disabled={!draft.trim()}>
                    {selected.approveLabel}<ArrowRight size={15} aria-hidden="true" />
                  </button>
                  <button type="button" className="dr-btn dr-btn--ghost" onClick={() => setMode('changes')}>
                    <PenLine size={14} aria-hidden="true" />{selected.changesLabel}
                  </button>
                </div>}
              </div>
            </>}
          </section>
        </div>

        <section className="dr-floor" aria-labelledby="dr-floor-title">
          <div className="dr-floor-head">
            <h2 id="dr-floor-title">The studio floor<span>.</span></h2>
            <p>Three sheets on the table · updated today</p>
          </div>
          <div className="dr-floor-grid">
            {DAYBOOK_PROJECTS.map((project) => <article key={project.id} className="dr-proj">
              <figure><img src={project.image} alt={project.imageAlt} loading="lazy" /></figure>
              <div className="dr-proj-body">
                <p className="dr-proj-kicker">{project.type} · {project.location}</p>
                <h3>{project.title}</h3>
                <p className="dr-proj-meta">{project.clientName} · {project.stageLabel}</p>
                <div className="dr-dim" role="img" aria-label={`${project.progress}% complete`}>
                  <span style={{ width: `${project.progress}%` }} />
                  <em>{project.progress}%</em>
                </div>
                <p className="dr-proj-next"><span>Next</span>{project.nextStep}</p>
              </div>
            </article>)}
          </div>
          <div className="dr-floor-cols">
            <div className="dr-next">
              <h3>Next<span>.</span></h3>
              <ol>
                {DAYBOOK_UPCOMING.map((item) => <li key={`${item.day}-${item.date}`}>
                  <span className="dr-next-date"><strong>{item.day}</strong>{item.date}</span>
                  <span className="dr-next-copy"><strong>{item.title}</strong><small>{item.meta}</small></span>
                </li>)}
              </ol>
            </div>
            <div className="dr-week">
              <h3>This week<span>.</span></h3>
              <dl className="dr-week-stats">
                {DAYBOOK_WEEK.stats.map((stat) => <div key={stat.label}>
                  <dt>{stat.label}</dt>
                  <dd>{stat.value}</dd>
                </div>)}
              </dl>
              <p className="dr-focus"><span>Focus next week</span>{DAYBOOK_WEEK.focus}</p>
              <p className="dr-week-note">Handled today: {handledNeeds.length} of {TOTAL_NEEDS}</p>
            </div>
          </div>
        </section>

        <footer className="dr-foot">
          <span>own. Studio Desk · Drafting room preview</span>
          <button type="button" className="dr-reset" onClick={desk.reset}>Reset sample day</button>
        </footer>
      </main>
    </div>

    {desk.toast && <div className="dr-toast">
      <p role="status"><Check size={15} aria-hidden="true" /><span>{desk.toast.message}</span></p>
      <button type="button" className="dr-toast-undo" onClick={() => desk.undo(desk.toast?.needId)}>Undo</button>
      <button type="button" className="dr-toast-x" aria-label="Dismiss" onClick={desk.dismissToast}><X size={14} aria-hidden="true" /></button>
    </div>}
  </div>;
}
