'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, ChevronDown, ChevronLeft, ChevronRight, PenLine, Undo2, X } from 'lucide-react';
import { AutoTextarea } from './AutoTextarea';
import {
  DAYBOOK_NEEDS, DAYBOOK_PROJECTS, DAYBOOK_UPCOMING, DAYBOOK_WEEK,
  outcomeLabel, pad2, rankOf, TOTAL_NEEDS, useDesk, useHotkeys
} from './desk';

export function QuietDesk() {
  const desk = useDesk();
  const { selected, resolution, openNeeds, handledNeeds, draft } = desk;
  const [mode, setMode] = useState<'idle' | 'changes'>('idle');
  const [note, setNote] = useState('');
  const [studioOpen, setStudioOpen] = useState(false);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const firstName = selected.owner.split(' ')[0];
  const allClear = openNeeds.length === 0;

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

  useEffect(() => {
    if (openNeeds.length === 0) setStudioOpen(true);
  }, [openNeeds.length]);

  function cancelChanges() {
    setMode('idle');
    setNote('');
  }

  useHotkeys({
    arrowright: () => desk.move(1),
    arrowleft: () => desk.move(-1),
    j: () => desk.move(1),
    k: () => desk.move(-1),
    a: () => { if (!resolution && draft.trim()) desk.resolve('approved'); },
    c: () => { if (!resolution) setMode('changes'); },
    escape: () => { if (mode === 'changes') cancelChanges(); }
  });

  return <div className="qd" data-mockup="quiet-desk">
    <header className="qd-top">
      <div className="qd-top-in">
        <span className="qd-brand">own<span>.</span> <em>Studio Desk</em></span>
        <div className="qd-top-tools">
          <span className="qd-date">Friday 11 December</span>
          <span className="qd-avatar" aria-label="John Neal">JN</span>
        </div>
      </div>
    </header>

    <div className="qd-wrap">
      <aside className="qd-rail" aria-label="Decisions in this queue">
        <p className="qd-rail-title">Needs you</p>
        <ol className="qd-rail-list">
          {DAYBOOK_NEEDS.map((need) => {
            const done = desk.resolved[need.id];
            const isCurrent = selected.id === need.id;
            return <li key={need.id}>
              <button
                type="button"
                className="qd-rail-item"
                data-current={isCurrent || undefined}
                data-outcome={done?.outcome}
                aria-current={isCurrent ? 'true' : undefined}
                onClick={() => desk.select(need.id)}
              >
                <span className="qd-rail-no" aria-hidden="true">{done ? <Check size={13} strokeWidth={2.4} /> : pad2(rankOf(need.id))}</span>
                <span className="qd-rail-name">{need.title}</span>
              </button>
            </li>;
          })}
        </ol>
        <p className="qd-rail-foot">{handledNeeds.length} of {TOTAL_NEEDS} cleared</p>
      </aside>

      <main className="qd-main">
        <h1 className="qd-hello">Good morning, John<span className="qd-dot" aria-hidden="true">.</span></h1>
        <p className="qd-hello-sub">One thing at a time. Here is what needs you first.</p>

        <div className="qd-progress">
          <button type="button" className="qd-arrow" onClick={() => desk.move(-1)} aria-label="Previous decision"><ChevronLeft size={17} aria-hidden="true" /></button>
          <div className="qd-progress-mid">
            <p className="qd-progress-text">{allClear ? 'All clear' : `Decision ${Math.min(handledNeeds.length + 1, TOTAL_NEEDS)} of ${TOTAL_NEEDS}`}<span> · {openNeeds.length} waiting</span></p>
            <span className="qd-dots" aria-hidden="true">
              {DAYBOOK_NEEDS.map((need) => <i
                key={need.id}
                data-done={Boolean(desk.resolved[need.id]) || undefined}
                data-current={need.id === selected.id && !desk.resolved[need.id] ? true : undefined}
              />)}
            </span>
          </div>
          <button type="button" className="qd-arrow" onClick={() => desk.move(1)} aria-label="Next decision"><ChevronRight size={17} aria-hidden="true" /></button>
        </div>

        {resolution ? <article className="qd-sheet qd-sheet--done" data-outcome={resolution.outcome} aria-labelledby="qd-done-title">
          <span className="qd-done-mark" aria-hidden="true"><Check size={26} strokeWidth={1.8} /></span>
          <p className="qd-kicker">{selected.kindLabel} · {handledNeeds.length} of {TOTAL_NEEDS} cleared</p>
          <h2 id="qd-done-title">{outcomeLabel(selected, resolution)}<span className="qd-dot" aria-hidden="true">.</span></h2>
          <p className="qd-done-text">{resolution.outcome === 'approved' ? selected.approveDone : selected.changesDone}</p>
          {resolution.note && <blockquote className="qd-done-note">“{resolution.note}”</blockquote>}
          <p className="qd-done-next">{resolution.outcome === 'approved' ? selected.nextApproved : selected.nextChanges}</p>
          <div className="qd-done-actions">
            {openNeeds.length > 0
              ? <button ref={nextRef} type="button" className="qd-btn qd-btn--primary" onClick={() => desk.select(openNeeds[0].id)}>Next decision<ArrowRight size={17} aria-hidden="true" /></button>
              : <p className="qd-done-clear">{allClear ? 'You’re clear for today. The studio picture is below.' : 'You’re clear for today.'}</p>}
            <button type="button" className="qd-textbtn" onClick={() => desk.undo(selected.id)}><Undo2 size={14} aria-hidden="true" />Undo</button>
          </div>
        </article> : <article className="qd-sheet" aria-labelledby="qd-title">
          <header className="qd-sheet-head">
            <p className="qd-kicker">{selected.kindLabel} · {selected.context}</p>
            <h2 id="qd-title">{selected.title}{!/[.!?]$/.test(selected.title) && <span className="qd-dot" aria-hidden="true">.</span>}</h2>
            <p className="qd-why">{selected.reason}</p>
            <p className="qd-by">{selected.owner} · {selected.ownerRole} <span aria-hidden="true">·</span> {selected.due}</p>
          </header>

          <div className="qd-sheet-grid">
            <section className="qd-brief" aria-label="The brief">
              <h3>The brief</h3>
              <p>{selected.detail}</p>
              <blockquote className="qd-quote">“{selected.evidence.brief}”</blockquote>
              <h3>What {firstName} checked</h3>
              <ul className="qd-checks">
                {selected.evidence.checks.map((check) => <li key={check}><Check size={14} strokeWidth={2.2} aria-hidden="true" /><span>{check}</span></li>)}
              </ul>
              <p className="qd-received">{selected.evidence.received}</p>
              <dl className="qd-points">
                {selected.points.map((point) => <div key={point.label}>
                  <dt>{point.label}</dt>
                  <dd>{point.value}</dd>
                </div>)}
              </dl>
            </section>

            <section className="qd-reply" aria-label="Prepared reply">
              <div className="qd-reply-head">
                <label htmlFor="qd-draft">{selected.draftLabel}</label>
                {selected.recipient && <span>To {selected.recipient}</span>}
              </div>
              {selected.subject && <p className="qd-subject"><span>Subject</span>{selected.subject}</p>}
              <AutoTextarea
                id="qd-draft"
                className="qd-letter"
                value={draft}
                onChange={(event) => desk.setDraft(event.target.value)}
                spellCheck
              />
              <p className="qd-hint">{selected.draftHint ?? 'Check the words before you approve.'}</p>
            </section>
          </div>

          <footer className="qd-actions">
            {mode === 'changes' ? <form className="qd-changes" onSubmit={(event) => {
              event.preventDefault();
              desk.resolve('changes', note.trim() || undefined);
              cancelChanges();
            }}>
              <label htmlFor="qd-note">{selected.changesPrompt}</label>
              <textarea id="qd-note" ref={noteRef} rows={2} value={note} onChange={(event) => setNote(event.target.value)} />
              <div className="qd-action-row">
                <button type="submit" className="qd-btn qd-btn--primary">{selected.changesSubmitLabel ?? 'Send back'}</button>
                <button type="button" className="qd-btn qd-btn--text" onClick={cancelChanges}>Cancel</button>
              </div>
            </form> : <div className="qd-action-row">
              <button type="button" className="qd-btn qd-btn--primary" onClick={() => desk.resolve('approved')} disabled={!draft.trim()}>
                {selected.approveLabel}<ArrowRight size={17} aria-hidden="true" />
              </button>
              <button type="button" className="qd-btn qd-btn--text" onClick={() => setMode('changes')}>
                <PenLine size={15} aria-hidden="true" />{selected.changesLabel}
              </button>
              <p className="qd-keys"><kbd>←</kbd><kbd>→</kbd> move · <kbd>A</kbd> approve · <kbd>C</kbd> changes</p>
            </div>}
          </footer>
        </article>}

        <div className="qd-look">
          <p><strong>While you decide:</strong> 3 jobs moving · 4 things ahead · {handledNeeds.length} of {TOTAL_NEEDS} cleared</p>
          <button type="button" className="qd-textbtn" aria-expanded={studioOpen} onClick={() => setStudioOpen((value) => !value)}>
            {studioOpen ? 'Hide the studio' : 'Look at the studio'}
            <ChevronDown size={15} aria-hidden="true" data-open={studioOpen || undefined} />
          </button>
        </div>

        {studioOpen && <section className="qd-studio" aria-labelledby="qd-studio-title">
          <div className="qd-studio-head">
            <h2 id="qd-studio-title">In the studio<span className="qd-dot" aria-hidden="true">.</span></h2>
            <p>Three jobs are moving today. Here is where each one stands.</p>
          </div>
          <div className="qd-projects">
            {DAYBOOK_PROJECTS.map((project) => <article key={project.id} className="qd-proj">
              <figure><img src={project.image} alt={project.imageAlt} loading="lazy" /></figure>
              <div className="qd-proj-body">
                <p className="qd-proj-kicker">{project.type} · {project.location}</p>
                <h3>{project.title}</h3>
                <p className="qd-proj-meta">{project.clientName} · {project.stageLabel}</p>
                <div className="qd-bar-row">
                  <span className="qd-bar" role="img" aria-label={`${project.progress}% complete`}><i style={{ width: `${project.progress}%` }} /></span>
                  <span>{project.progress}%</span>
                </div>
              </div>
            </article>)}
          </div>
          <div className="qd-studio-cols">
            <div>
              <h3>Next<span className="qd-dot" aria-hidden="true">.</span></h3>
              <ol className="qd-next">
                {DAYBOOK_UPCOMING.map((item) => <li key={`${item.day}-${item.date}`}>
                  <span className="qd-next-date"><strong>{item.day}</strong>{item.date}</span>
                  <span className="qd-next-copy"><strong>{item.title}</strong><small>{item.meta}</small></span>
                </li>)}
              </ol>
            </div>
            <div>
              <h3>This week<span className="qd-dot" aria-hidden="true">.</span></h3>
              <dl className="qd-stats">
                {DAYBOOK_WEEK.stats.map((stat) => <div key={stat.label}>
                  <dt>{stat.label}</dt>
                  <dd>{stat.value}</dd>
                </div>)}
              </dl>
              <p className="qd-focus"><span>Focus next week</span>{DAYBOOK_WEEK.focus}</p>
            </div>
          </div>
        </section>}

        <footer className="qd-foot">
          <span>own. Studio Desk · Friday 11 December 2026</span>
          <button type="button" className="qd-textbtn" onClick={desk.reset}>Reset sample day</button>
        </footer>
      </main>
    </div>

    {desk.toast && <div className="qd-toast">
      <p role="status"><Check size={15} aria-hidden="true" /><span>{desk.toast.message}</span></p>
      <button type="button" className="qd-toast-undo" onClick={() => desk.undo(desk.toast?.needId)}>Undo</button>
      <button type="button" className="qd-toast-x" aria-label="Dismiss" onClick={desk.dismissToast}><X size={14} aria-hidden="true" /></button>
    </div>}
  </div>;
}
