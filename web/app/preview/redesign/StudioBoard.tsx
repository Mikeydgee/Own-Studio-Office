'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, ChevronDown, PenLine, Search, Undo2, X } from 'lucide-react';
import { AutoTextarea } from './AutoTextarea';
import {
  DAYBOOK_NEEDS, DAYBOOK_PROJECTS, DAYBOOK_UPCOMING, DAYBOOK_WEEK,
  outcomeLabel, pad2, rankOf, TOTAL_NEEDS, useDesk, useHotkeys
} from './desk';

const NAV = ['Today', 'Work', 'Projects', 'Clients', 'Money', 'Studio'];
const hold = (event: { preventDefault: () => void }) => event.preventDefault();

export function StudioBoard() {
  const desk = useDesk();
  const { selected, resolution, openNeeds, handledNeeds, draft } = desk;
  const [mode, setMode] = useState<'idle' | 'changes'>('idle');
  const [note, setNote] = useState('');
  const [briefOpen, setBriefOpen] = useState(false);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const firstName = selected.owner.split(' ')[0];

  useEffect(() => {
    setMode('idle');
    setNote('');
    setBriefOpen(false);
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
    arrowright: () => desk.move(1),
    arrowleft: () => desk.move(-1),
    a: () => { if (!resolution && draft.trim()) desk.resolve('approved'); },
    c: () => { if (!resolution) setMode('changes'); },
    escape: () => { if (mode === 'changes') cancelChanges(); }
  });

  return <div className="sb" data-mockup="studio-board">
    <header className="sb-top">
      <div className="sb-pill">
        <span className="sb-brand">own<span>.</span> <em>Studio Desk</em></span>
        <nav className="sb-nav" aria-label="Studio Desk">
          {NAV.map((item, index) => <a key={item} href="#mockup" onClick={hold} aria-current={index === 0 ? 'page' : undefined}>{item}</a>)}
        </nav>
        <div className="sb-tools">
          <span className="sb-search"><Search size={15} aria-hidden="true" /><span>Search or ask Robin</span></span>
          <span className="sb-avatar" aria-label="John Neal">JN</span>
        </div>
      </div>
    </header>

    <div className="sb-page">
      <header className="sb-mast">
        <div>
          <p className="sb-eyebrow">Friday 11 December · Nottingham</p>
          <h1>Good morning, John<span className="sb-dot" aria-hidden="true">.</span></h1>
        </div>
        <p className="sb-sum"><strong>{openNeeds.length} waiting</strong> · {handledNeeds.length} cleared · 3 jobs moving · 4 ahead</p>
      </header>

      <div className="sb-grid">
        <article className="sb-hero" aria-labelledby="sb-hero-title">
          {resolution ? <div className="sb-hero-done">
            <div className="sb-hero-top">
              <span className="sb-chip">{selected.kindLabel}</span>
              <span className="sb-hero-rank">Handled · {handledNeeds.length} of {TOTAL_NEEDS}</span>
            </div>
            <span className="sb-done-mark" aria-hidden="true"><Check size={22} strokeWidth={1.8} /></span>
            <p className="sb-hero-kicker">{resolution.outcome === 'approved' ? 'Done and moving' : 'Back to the team'}</p>
            <h2 id="sb-hero-title">{outcomeLabel(selected, resolution)}<span className="sb-dot" aria-hidden="true">.</span></h2>
            {resolution.note && <blockquote className="sb-hero-note">“{resolution.note}”</blockquote>}
            <p className="sb-hero-done-text">{resolution.outcome === 'approved' ? selected.approveDone : selected.changesDone}</p>
            <p className="sb-hero-next">{resolution.outcome === 'approved' ? selected.nextApproved : selected.nextChanges}</p>
            <div className="sb-hero-actions">
              <button type="button" className="sb-btn sb-btn--light" onClick={() => desk.undo(selected.id)}><Undo2 size={15} aria-hidden="true" />Undo</button>
              {openNeeds.length > 0
                ? <button ref={nextRef} type="button" className="sb-btn sb-btn--outline" onClick={() => desk.select(openNeeds[0].id)}>Next need<ArrowRight size={15} aria-hidden="true" /></button>
                : <span className="sb-clear-tag">You are clear for today.</span>}
            </div>
          </div> : <div className="sb-hero-live">
            <div className="sb-hero-top">
              <span className="sb-chip">{selected.kindLabel}</span>
              <span className="sb-hero-rank">{pad2(rankOf(selected.id))} / {pad2(TOTAL_NEEDS)}</span>
            </div>
            <h2 id="sb-hero-title">{selected.title}{!/[.!?]$/.test(selected.title) && <span className="sb-dot" aria-hidden="true">.</span>}</h2>
            <p className="sb-hero-meta">{selected.points.map((point) => point.value).join(' · ')}</p>
            <p className="sb-hero-why">{selected.reason}</p>

            <button type="button" className="sb-brief-toggle" aria-expanded={briefOpen} onClick={() => setBriefOpen((value) => !value)}>
              What {firstName} checked
              <ChevronDown size={14} aria-hidden="true" data-open={briefOpen || undefined} />
            </button>
            {briefOpen && <div className="sb-hero-brief">
              <blockquote>“{selected.evidence.brief}”</blockquote>
              <ul>{selected.evidence.checks.map((check) => <li key={check}><Check size={12} strokeWidth={2.2} aria-hidden="true" /><span>{check}</span></li>)}</ul>
              <p>{selected.evidence.received}</p>
            </div>}

            {mode === 'changes' ? <form className="sb-hero-form" onSubmit={(event) => {
              event.preventDefault();
              desk.resolve('changes', note.trim() || undefined);
              cancelChanges();
            }}>
              <label htmlFor="sb-note">{selected.changesPrompt}</label>
              <textarea id="sb-note" ref={noteRef} rows={2} value={note} onChange={(event) => setNote(event.target.value)} />
              <div className="sb-hero-actions">
                <button type="submit" className="sb-btn sb-btn--light">{selected.changesSubmitLabel ?? 'Send back'}</button>
                <button type="button" className="sb-btn sb-btn--outline" onClick={cancelChanges}>Cancel</button>
              </div>
            </form> : <>
              <div className="sb-draft">
                <div className="sb-draft-head">
                  <label htmlFor="sb-draft">{selected.draftLabel}</label>
                  {selected.recipient && <span>To {selected.recipient}</span>}
                </div>
                {selected.subject && <p className="sb-draft-subject">{selected.subject}</p>}
                <AutoTextarea
                  id="sb-draft"
                  value={draft}
                  onChange={(event) => desk.setDraft(event.target.value)}
                  spellCheck
                />
              </div>
              <div className="sb-hero-actions">
                <button type="button" className="sb-btn sb-btn--light" onClick={() => desk.resolve('approved')} disabled={!draft.trim()}>
                  {selected.approveLabel}<ArrowRight size={15} aria-hidden="true" />
                </button>
                <button type="button" className="sb-btn sb-btn--outline" onClick={() => setMode('changes')}>
                  <PenLine size={14} aria-hidden="true" />{selected.changesLabel}
                </button>
              </div>
            </>}
            <p className="sb-hero-foot">
              <span>Prepared by {selected.owner} · {selected.ownerRole}</span>
              <span>{selected.due}</span>
            </p>
          </div>}
        </article>

        <section className="sb-tile sb-week" aria-labelledby="sb-week-title">
          <div className="sb-tile-head">
            <h2 id="sb-week-title">This week<span className="sb-dot" aria-hidden="true">.</span></h2>
            <span className="sb-tag">5 – 11 Dec</span>
          </div>
          <dl className="sb-stats">
            {DAYBOOK_WEEK.stats.map((stat) => <div key={stat.label}>
              <dt>{stat.label}</dt>
              <dd>{stat.value}</dd>
            </div>)}
          </dl>
          <p className="sb-week-focus"><span>Focus next week</span>{DAYBOOK_WEEK.focus}</p>
        </section>

        <section className="sb-tile sb-next" aria-labelledby="sb-next-title">
          <div className="sb-tile-head">
            <h2 id="sb-next-title">Next<span className="sb-dot" aria-hidden="true">.</span></h2>
            <span className="sb-tag">4 ahead</span>
          </div>
          <ol className="sb-next-list">
            {DAYBOOK_UPCOMING.slice(0, 3).map((item) => <li key={`${item.day}-${item.date}`}>
              <span className="sb-next-date"><strong>{item.day}</strong>{item.date}</span>
              <span className="sb-next-copy"><strong>{item.title}</strong><small>{item.meta}</small></span>
            </li>)}
          </ol>
        </section>

        <section className="sb-tile sb-queue" aria-labelledby="sb-queue-title">
          <div className="sb-tile-head">
            <h2 id="sb-queue-title">Needs you<span className="sb-dot" aria-hidden="true">.</span></h2>
            <span className="sb-tag">{openNeeds.length} waiting</span>
          </div>
          <ul className="sb-queue-list">
            {DAYBOOK_NEEDS.map((need) => {
              const done = desk.resolved[need.id];
              const isSelected = selected.id === need.id;
              return <li key={need.id}>
                <button
                  type="button"
                  className="sb-qrow"
                  data-selected={isSelected || undefined}
                  data-outcome={done?.outcome}
                  aria-current={isSelected ? 'true' : undefined}
                  onClick={() => desk.select(need.id)}
                >
                  <span className="sb-qrank" aria-hidden="true">{done ? <Check size={13} strokeWidth={2.2} /> : pad2(rankOf(need.id))}</span>
                  <span className="sb-qcopy">
                    <strong>{need.title}</strong>
                    <small>{done ? outcomeLabel(need, done) : `${need.kindLabel} · ${need.due}`}</small>
                  </span>
                </button>
              </li>;
            })}
          </ul>
          <p className="sb-queue-hint"><kbd>←</kbd><kbd>→</kbd> move · <kbd>A</kbd> approve · <kbd>C</kbd> changes</p>
        </section>

        {DAYBOOK_PROJECTS.map((project, index) => <article key={project.id} className={`sb-proj sb-p${index + 1}`}>
          <figure><img src={project.image} alt={project.imageAlt} loading="lazy" /></figure>
          <div className="sb-proj-body">
            <p className="sb-proj-kicker">{project.type} · {project.location}</p>
            <h2>{project.title}<span className="sb-dot" aria-hidden="true">.</span></h2>
            <p className="sb-proj-meta">{project.clientName} · {project.stageLabel}</p>
            <div className="sb-bar-row">
              <span className="sb-bar" role="img" aria-label={`${project.progress}% complete`}><i style={{ width: `${project.progress}%` }} /></span>
              <span className="sb-pct">{project.progress}%</span>
            </div>
            {index === 0 && <p className="sb-proj-next">{project.nextStep}</p>}
          </div>
        </article>)}
      </div>

      <footer className="sb-foot">
        <span>own. Studio Desk · Friday 11 December 2026</span>
        <button type="button" className="sb-reset" onClick={desk.reset}>Reset sample day</button>
      </footer>
    </div>

    {desk.toast && <div className="sb-toast">
      <p role="status"><Check size={15} aria-hidden="true" /><span>{desk.toast.message}</span></p>
      <button type="button" className="sb-toast-undo" onClick={() => desk.undo(desk.toast?.needId)}>Undo</button>
      <button type="button" className="sb-toast-x" aria-label="Dismiss" onClick={desk.dismissToast}><X size={14} aria-hidden="true" /></button>
    </div>}
  </div>;
}
