'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, FileText, Folder, House, Menu, PenLine, Search, Undo2, Users, X } from 'lucide-react';
import { AutoTextarea } from './AutoTextarea';
import {
  DAYBOOK_NEEDS, DAYBOOK_PROJECTS, DAYBOOK_UPCOMING, DAYBOOK_WEEK,
  outcomeLabel, pad2, rankOf, TOTAL_NEEDS, useDesk, useHotkeys, type Need
} from './desk';

const NAV = ['Today', 'Work', 'Projects', 'Clients', 'Money', 'Studio'];
const MOBILE_NAV = [
  { label: 'Today', icon: House, active: true },
  { label: 'Work', icon: FileText },
  { label: 'Projects', icon: Folder },
  { label: 'Clients', icon: Users },
  { label: 'More', icon: Menu }
];
const hold = (event: { preventDefault: () => void }) => event.preventDefault();

export function EditorialLedger() {
  const desk = useDesk();
  const { selected, resolution, openNeeds, handledNeeds, draft } = desk;
  const [mode, setMode] = useState<'idle' | 'changes'>('idle');
  const [note, setNote] = useState('');
  const [openProject, setOpenProject] = useState<string | null>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const firstName = selected.owner.split(' ')[0];
  const featured = DAYBOOK_PROJECTS[0];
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

  const renderRow = (need: Need) => {
    const done = desk.resolved[need.id];
    const isSelected = selected.id === need.id;
    return <button
      key={need.id}
      type="button"
      className="el-row"
      data-selected={isSelected || undefined}
      data-outcome={done?.outcome}
      aria-current={isSelected ? 'true' : undefined}
      onClick={() => desk.select(need.id)}
    >
      <span className="el-row-rank" aria-hidden="true">{done ? <Check size={15} strokeWidth={2} /> : pad2(rankOf(need.id))}</span>
      <span className="el-row-main">
        <span className="el-row-kind">{need.kindLabel} · {need.context}</span>
        <span className="el-row-title">{need.title}</span>
        <span className="el-row-meta">{done ? outcomeLabel(need, done) : need.meta}</span>
      </span>
      <ArrowRight className="el-row-arrow" size={16} aria-hidden="true" />
    </button>;
  };

  return <div className="el" data-mockup="editorial-ledger">
    <header className="el-top">
      <div className="el-top-in">
        <span className="el-brand">
          <span className="el-word">own<span>.</span></span>
          <span className="el-word-sub">Studio Desk</span>
        </span>
        <nav className="el-nav" aria-label="Studio Desk">
          {NAV.map((item, index) => <a
            key={item}
            href="#mockup"
            onClick={hold}
            aria-current={index === 0 ? 'page' : undefined}
          >{item}{item === 'Work' && <em aria-label={`${openNeeds.length} waiting`}>{openNeeds.length}</em>}</a>)}
        </nav>
        <div className="el-top-tools">
          <span className="el-search"><Search size={15} aria-hidden="true" /><span>Search or ask Robin</span><kbd>⌘K</kbd></span>
          <span className="el-avatar" aria-label="John Neal">JN</span>
        </div>
      </div>
    </header>

    <div className="el-page">
      <header className="el-mast">
        <div className="el-mast-copy">
          <p className="el-eyebrow">Friday 11 December · Nottingham</p>
          <h1>Good morning, John<span className="el-dot" aria-hidden="true">.</span></h1>
          <p className="el-lede">A clear view of what needs you, what is moving, and what comes next.</p>
        </div>
        <div className="el-mast-side">
          <div className="el-progress" role="group" aria-label={`${handledNeeds.length} of ${TOTAL_NEEDS} decisions cleared`}>
            <p className="el-progress-num">{handledNeeds.length}<i> / {TOTAL_NEEDS}</i></p>
            <p className="el-progress-label">decisions cleared</p>
            <span className="el-progress-dots" aria-hidden="true">
              {DAYBOOK_NEEDS.map((need) => <i key={need.id} data-done={Boolean(desk.resolved[need.id]) || undefined} />)}
            </span>
          </div>
          <div className="el-mast-links">
            <a href="#mockup" onClick={hold}>Weekly brief</a>
            <a href="#mockup" onClick={hold}>Approvals</a>
          </div>
        </div>
      </header>

      <section className="el-needs" aria-labelledby="el-needs-title">
        <div className="el-sec-head">
          <div className="el-sec-title">
            <span className="el-sec-no" aria-hidden="true">01</span>
            <h2 id="el-needs-title">Needs you<span className="el-dot" aria-hidden="true">.</span></h2>
            <span className="el-count">{openNeeds.length} waiting</span>
          </div>
          <p className="el-sec-hint">In the order they matter. <kbd>↑</kbd><kbd>↓</kbd> move · <kbd>A</kbd> approve · <kbd>C</kbd> changes</p>
        </div>

        <div className="el-needs-grid">
          <div className="el-queue">
            {allClear && <div className="el-clear">
              <p className="el-clear-kicker">All clear</p>
              <p className="el-clear-title">You are clear for now<span className="el-dot" aria-hidden="true">.</span></p>
              <p className="el-clear-text">Nothing else is waiting for your decision today. New work will appear here as soon as it needs you.</p>
              <button type="button" className="el-textbtn" onClick={desk.reset}>Reset sample day</button>
            </div>}
            {openNeeds.map(renderRow)}
            {handledNeeds.length > 0 && <p className="el-handled-label">Handled today · {handledNeeds.length}</p>}
            {handledNeeds.map(renderRow)}
          </div>

          <aside className="el-reader" aria-label="Selected decision">
            {resolution ? <article className="el-card el-card--done" data-outcome={resolution.outcome} aria-labelledby="el-review-title">
              <div className="el-card-top">
                <span className="el-chip">{selected.kindLabel}</span>
                <span className="el-card-by">{selected.context}</span>
              </div>
              <h3 id="el-review-title">{selected.title}{!/[.!?]$/.test(selected.title) && <span className="el-dot" aria-hidden="true">.</span>}</h3>
              <div className="el-done">
                <span className="el-done-mark" aria-hidden="true"><Check size={22} strokeWidth={1.8} /></span>
                <p className="el-done-kicker">{resolution.outcome === 'approved' ? 'Done and moving' : 'Back to the team'}</p>
                <h4>{outcomeLabel(selected, resolution)}<span className="el-dot" aria-hidden="true">.</span></h4>
                <p className="el-done-text">{resolution.outcome === 'approved' ? selected.approveDone : selected.changesDone}</p>
                {resolution.note && <blockquote className="el-done-note">“{resolution.note}”</blockquote>}
                <p className="el-done-next">{resolution.outcome === 'approved' ? selected.nextApproved : selected.nextChanges}</p>
              </div>
              <div className="el-actions">
                <button type="button" className="el-btn el-btn--ghost" onClick={() => desk.undo(selected.id)}><Undo2 size={15} aria-hidden="true" />Undo</button>
                {openNeeds.length > 0 && <button ref={nextRef} type="button" className="el-btn el-btn--primary" onClick={() => desk.select(openNeeds[0].id)}>Next need<ArrowRight size={16} aria-hidden="true" /></button>}
              </div>
            </article> : <article className="el-card" aria-labelledby="el-review-title">
              <div className="el-card-top">
                <span className="el-chip">{selected.kindLabel}</span>
                <span className="el-card-by">Prepared by {selected.owner} · {selected.ownerRole}</span>
              </div>
              <h3 id="el-review-title">{selected.title}{!/[.!?]$/.test(selected.title) && <span className="el-dot" aria-hidden="true">.</span>}</h3>
              <p className="el-why">{selected.reason}</p>
              <p className="el-detail">{selected.detail}</p>

              <dl className="el-points">
                {selected.points.map((point) => <div key={point.label}>
                  <dt>{point.label}</dt>
                  <dd>{point.value}</dd>
                </div>)}
              </dl>

              <div className="el-evidence">
                <h4>What {firstName} checked</h4>
                <ul>
                  {selected.evidence.checks.map((check) => <li key={check}><Check size={13} strokeWidth={2.2} aria-hidden="true" /><span>{check}</span></li>)}
                </ul>
                <p className="el-received">{selected.evidence.received}</p>
              </div>

              <div className="el-letter">
                <div className="el-letter-head">
                  <label htmlFor="el-draft">{selected.draftLabel}</label>
                  {selected.recipient && <span>To {selected.recipient}</span>}
                </div>
                {selected.subject && <p className="el-subject"><span>Subject</span>{selected.subject}</p>}
                <AutoTextarea
                  id="el-draft"
                  value={draft}
                  onChange={(event) => desk.setDraft(event.target.value)}
                  spellCheck
                />
                <p className="el-hint">{selected.draftHint ?? 'Check the words before you approve.'}</p>
              </div>

              {mode === 'changes' ? <form className="el-changes" onSubmit={(event) => {
                event.preventDefault();
                desk.resolve('changes', note.trim() || undefined);
                cancelChanges();
              }}>
                <label htmlFor="el-note">{selected.changesPrompt}</label>
                <textarea id="el-note" ref={noteRef} value={note} onChange={(event) => setNote(event.target.value)} rows={2} />
                <div className="el-actions">
                  <button type="submit" className="el-btn el-btn--primary">{selected.changesSubmitLabel ?? 'Send back'}</button>
                  <button type="button" className="el-btn el-btn--ghost" onClick={cancelChanges}>Cancel</button>
                </div>
              </form> : <div className="el-actions">
                <button type="button" className="el-btn el-btn--primary" onClick={() => desk.resolve('approved')} disabled={!draft.trim()}>
                  {selected.approveLabel}<ArrowRight size={16} aria-hidden="true" />
                </button>
                <button type="button" className="el-btn el-btn--ghost" onClick={() => setMode('changes')}>
                  <PenLine size={15} aria-hidden="true" />{selected.changesLabel}
                </button>
              </div>}
            </article>}
          </aside>
        </div>
      </section>

      <section className="el-studio" aria-labelledby="el-studio-title">
        <figure className="el-feature">
          <img src={featured.image} alt={featured.imageAlt} loading="lazy" />
          <figcaption>
            <p className="el-eyebrow el-eyebrow--light">In the studio · {featured.location}</p>
            <h3>{featured.title}</h3>
            <p>{featured.stageLabel} · {featured.progress}% complete</p>
          </figcaption>
        </figure>
        <div className="el-studio-side">
          <div className="el-sec-head el-sec-head--tight">
            <div className="el-sec-title">
              <span className="el-sec-no" aria-hidden="true">02</span>
              <h2 id="el-studio-title">In the studio<span className="el-dot" aria-hidden="true">.</span></h2>
            </div>
            <a className="el-more" href="#mockup" onClick={hold}>All projects <ArrowRight size={14} aria-hidden="true" /></a>
          </div>
          <p className="el-section-lede">Three jobs are moving today. Here is where each one stands.</p>
          <ul className="el-projects">
            {DAYBOOK_PROJECTS.map((project) => <li key={project.id} data-open={openProject === project.id || undefined}>
              <button
                type="button"
                className="el-project"
                aria-expanded={openProject === project.id}
                onClick={() => setOpenProject(openProject === project.id ? null : project.id)}
              >
                <span className="el-project-copy">
                  <strong>{project.title}</strong>
                  <small>{project.clientName} · {project.stageLabel}</small>
                </span>
                <span className="el-project-bar">
                  <span className="el-bar" role="img" aria-label={`${project.progress}% complete`}><i style={{ width: `${project.progress}%` }} /></span>
                  <small>{project.progress}%</small>
                </span>
                <ArrowRight className="el-project-arrow" size={15} aria-hidden="true" />
              </button>
              {openProject === project.id && <div className="el-project-more">
                <p>{project.description}</p>
                <p className="el-project-next"><span>Next step</span>{project.nextStep}</p>
              </div>}
            </li>)}
          </ul>
          <p className="el-studio-note">Next studio milestone: the lighting and joinery samples are due for review on Wednesday.</p>
        </div>
      </section>

      <section className="el-quiet" aria-label="Looking ahead">
        <div className="el-quiet-col">
          <div className="el-sec-head el-sec-head--tight">
            <h2>Next<span className="el-dot" aria-hidden="true">.</span></h2>
            <span className="el-aside">After today</span>
          </div>
          <ul className="el-next">
            {DAYBOOK_UPCOMING.map((item) => <li key={`${item.day}-${item.date}`}>
              <span className="el-next-date"><strong>{item.day}</strong><span>{item.date}</span></span>
              <span className="el-next-copy"><strong>{item.title}</strong><small>{item.meta}</small></span>
            </li>)}
          </ul>
        </div>
        <div className="el-quiet-col">
          <div className="el-sec-head el-sec-head--tight">
            <h2>This week<span className="el-dot" aria-hidden="true">.</span></h2>
            <span className="el-aside">5 – 11 December</span>
          </div>
          <dl className="el-stats">
            {DAYBOOK_WEEK.stats.map((stat) => <div key={stat.label}>
              <dt>{stat.label}</dt>
              <dd>{stat.value}</dd>
            </div>)}
          </dl>
          <ul className="el-week-notes">
            {DAYBOOK_WEEK.moved.slice(0, 2).map((item) => <li key={item.title}>
              <strong>{item.title}</strong>
              <p>{item.detail}</p>
            </li>)}
            <li>
              <span className="el-label">Focus next week</span>
              <p>{DAYBOOK_WEEK.focus}</p>
            </li>
          </ul>
        </div>
      </section>

      <footer className="el-foot">
        <span>own. Studio Desk · Friday 11 December 2026</span>
        <button type="button" className="el-textbtn" onClick={desk.reset}>Reset sample day</button>
      </footer>
    </div>

    <nav className="el-mobnav" aria-label="Studio Desk phone navigation">
      {MOBILE_NAV.map((item) => {
        const Icon = item.icon;
        return <a key={item.label} href="#mockup" onClick={hold} aria-current={item.active ? 'page' : undefined}>
          <Icon size={19} aria-hidden="true" />
          <span>{item.label}</span>
          {item.label === 'Work' && openNeeds.length > 0 && <em aria-label={`${openNeeds.length} waiting`}>{openNeeds.length}</em>}
        </a>;
      })}
    </nav>

    {desk.toast && <div className="el-toast">
      <p role="status"><Check size={15} aria-hidden="true" /><span>{desk.toast.message}</span></p>
      <button type="button" className="el-toast-undo" onClick={() => desk.undo(desk.toast?.needId)}>Undo</button>
      <button type="button" className="el-toast-x" aria-label="Dismiss" onClick={desk.dismissToast}><X size={14} aria-hidden="true" /></button>
    </div>}
  </div>;
}
