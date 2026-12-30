'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, Clock3 } from 'lucide-react';
import type { ExtraWork, Need, NeedOutcome, Resolution } from './data';
import { TinyBar } from './ui';

function statusTone(status: ExtraWork['status']) {
  if (status === 'done') return 'done';
  if (status === 'queued') return 'quiet';
  return 'progress';
}

export function ReviewPanel({ need, variant, draft, onDraft, resolution, onResolve, onUndo, onOpenWork, onNext, nextLabel, autoFocusNext }: {
  need: Need;
  variant: 'today' | 'work';
  draft: string;
  onDraft: (value: string) => void;
  resolution?: Resolution;
  onResolve: (outcome: NeedOutcome, note?: string) => void;
  onUndo: () => void;
  onOpenWork?: () => void;
  onNext?: () => void;
  nextLabel?: string;
  autoFocusNext?: boolean;
}) {
  const [mode, setMode] = useState<'idle' | 'changes'>('idle');
  const [note, setNote] = useState('');
  const nextRef = useRef<HTMLButtonElement>(null);
  const draftRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (autoFocusNext && resolution && onNext) nextRef.current?.focus();
  }, [autoFocusNext, resolution, onNext]);

  // The prepared reply grows to show every word; nothing is hidden below a scroll edge.
  useEffect(() => {
    const node = draftRef.current;
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = `${node.scrollHeight + 2}px`;
  }, [draft, need.id, resolution]);
  const titleId = `review-title-${variant}-${need.id}`;
  const draftId = `draft-${variant}-${need.id}`;
  const noteId = `note-${variant}-${need.id}`;
  const firstName = need.owner.split(' ')[0];

  if (resolution) {
    const approved = resolution.outcome === 'approved';
    const heading = approved ? (need.approveTitle ?? 'Approved and queued') : (need.changesTitle ?? 'Changes requested');
    const body = approved ? need.approveDone : need.changesDone;
    const next = approved ? need.nextApproved : need.nextChanges;
    return <article className="db-panel db-review-card db-review-resolved" aria-labelledby={titleId}>
      <header className="db-review-head">
        <div className="db-review-top">
          <span className="db-tag">{need.kindLabel}</span>
          <span className="db-review-context">{need.context}</span>
          <span className="db-pill" data-tone={approved ? 'done' : 'attention'}>{approved ? 'Handled' : 'Sent back'}</span>
        </div>
        <h3 id={titleId}>{need.title}<span className="db-period" aria-hidden="true" /></h3>
        <p className="db-review-byline">{need.owner} · {need.ownerRole} <span aria-hidden="true">·</span> {need.due}</p>
      </header>
      <div className="db-review-body db-resolved">
        <span className="db-resolved-mark" aria-hidden="true"><Check size={24} strokeWidth={1.8} /></span>
        <p className="db-resolved-kicker">{approved ? 'Done and moving' : 'Back to the team'}</p>
        <h4>{heading}<span className="db-period" aria-hidden="true" /></h4>
        <p className="db-resolved-text">{body}</p>
        {resolution.note && <blockquote className="db-resolved-note">“{resolution.note}”</blockquote>}
        <p className="db-resolved-next">{next}</p>
        {variant === 'today' && onOpenWork && <p className="db-review-more">
          <button type="button" className="db-link" onClick={onOpenWork}>Open in Work <ArrowRight size={14} aria-hidden="true" /></button>
        </p>}
      </div>
      <footer className="db-actionbar">
        <button type="button" className="db-btn db-btn--ghost" onClick={onUndo}>Undo</button>
        {onNext && nextLabel && <button ref={nextRef} type="button" className="db-btn db-btn--primary" onClick={onNext}>{nextLabel} <ArrowRight size={15} aria-hidden="true" /></button>}
      </footer>
    </article>;
  }

  return <article className="db-panel db-review-card" aria-labelledby={titleId}>
    <header className="db-review-head">
      <div className="db-review-top">
        <span className="db-tag">{need.kindLabel}</span>
        <span className="db-review-context">{need.context}</span>
        {variant === 'work' && <span className="db-pill" data-tone="attention">Needs you</span>}
      </div>
      <h3 id={titleId}>{need.title}<span className="db-period" aria-hidden="true" /></h3>
      <p className="db-review-byline">{need.owner} · {need.ownerRole} <span aria-hidden="true">·</span> {need.due}</p>
    </header>

    <div className="db-review-body">
      <p className="db-why">{need.reason}</p>
      <p className="db-detail">{need.detail}</p>

      {need.points.length > 0 && <dl className="db-points">
        {need.points.map((point) => <div key={point.label}>
          <dt>{point.label}</dt>
          <dd>{point.value}</dd>
        </div>)}
      </dl>}

      {variant === 'work' && <section className="db-evidence" aria-label="What has been checked">
        <div className="db-evidence-grid">
          <div>
            <h4>From the brief</h4>
            <blockquote>{need.evidence.brief}</blockquote>
          </div>
          <div>
            <h4>What {firstName} checked</h4>
            <ul>
              {need.evidence.checks.map((check) => <li key={check}>{check}</li>)}
            </ul>
          </div>
        </div>
        <p className="db-evidence-received">{need.evidence.received}</p>
      </section>}

      <div className="db-draft">
        <div className="db-draft-head">
          <label htmlFor={draftId}>{need.draftLabel}</label>
          {need.recipient && <span className="db-draft-to">To {need.recipient}</span>}
        </div>
        {need.subject && <p className="db-draft-subject"><span>Subject</span>{need.subject}</p>}
        <textarea
          id={draftId}
          ref={draftRef}
          value={draft}
          onChange={(event) => onDraft(event.target.value)}
          rows={variant === 'work' ? 9 : 5}
          spellCheck
        />
        <p className="db-draft-hint">{need.draftHint ?? 'Check the words before you approve.'}</p>
      </div>

      {variant === 'today' && onOpenWork && <p className="db-review-more">
        <button type="button" className="db-link" onClick={onOpenWork}>Open in Work <ArrowRight size={14} aria-hidden="true" /></button>
      </p>}
    </div>

    <footer className="db-actionbar">
      {mode === 'changes'
        ? <form className="db-changes" onSubmit={(event) => {
          event.preventDefault();
          onResolve('changes', note.trim() || undefined);
          setMode('idle');
        }}>
          <label htmlFor={noteId}>{need.changesPrompt}</label>
          <textarea
            id={noteId}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            rows={2}
            autoFocus
          />
          <div className="db-changes-actions">
            <button type="submit" className="db-btn db-btn--primary">{need.changesSubmitLabel ?? 'Send back'}</button>
            <button type="button" className="db-btn db-btn--ghost" onClick={() => { setMode('idle'); setNote(''); }}>Cancel</button>
          </div>
        </form>
        : <>
          <button type="button" className="db-btn db-btn--primary" onClick={() => onResolve('approved')} disabled={!draft.trim()}>
            {need.approveLabel}
          </button>
          <button type="button" className="db-btn db-btn--ghost" onClick={() => setMode('changes')}>
            {need.changesLabel}
          </button>
        </>}
    </footer>
  </article>;
}

export function ExtraWorkPanel({ work, onOpenLink }: { work: ExtraWork; onOpenLink?: () => void }) {
  const titleId = `extra-title-${work.id}`;
  const doneSteps = work.steps.filter((step) => step.state === 'done').length;
  const progress = work.steps.length ? Math.round(((doneSteps + (work.steps.some((step) => step.state === 'current') ? 0.5 : 0)) / work.steps.length) * 100) : 100;
  return <article className="db-panel db-review-card db-extra-work" aria-labelledby={titleId}>
    <header className="db-review-head">
      <div className="db-review-top">
        <span className="db-tag">{work.kindLabel}</span>
        <span className="db-review-context">{work.context}</span>
        <span className="db-pill" data-tone={statusTone(work.status)}>{work.statusLabel}</span>
      </div>
      <h3 id={titleId}>{work.title}<span className="db-period" aria-hidden="true" /></h3>
      <p className="db-review-byline">{work.owner} · {work.ownerRole} <span aria-hidden="true">·</span> {work.due}</p>
    </header>

    <div className="db-review-body">
      <p className="db-why">{work.reason}</p>
      <p className="db-detail">{work.detail}</p>

      {work.points.length > 0 && <dl className="db-points">
        {work.points.map((point) => <div key={point.label}>
          <dt>{point.label}</dt>
          <dd>{point.value}</dd>
        </div>)}
      </dl>}

      {work.steps.length > 0 && <section className="db-steps-block" aria-label="Progress">
        <div className="db-steps-head">
          <h4>Progress</h4>
          <TinyBar value={progress} tone={work.status === 'done' ? 'olive' : 'clay'} label={`${progress}% complete`} />
        </div>
        <ol className="db-steps">
          {work.steps.map((step) => <li key={step.label} data-state={step.state}>
            <span className="db-step-dot" aria-hidden="true">{step.state === 'done' ? <Check size={12} strokeWidth={2} /> : null}</span>
            <span>{step.label}</span>
            <small>{step.state === 'done' ? 'Done' : step.state === 'current' ? 'Now' : 'Next'}</small>
          </li>)}
        </ol>
      </section>}

      <p className="db-extra-note"><Clock3 size={15} aria-hidden="true" /> {work.note}</p>
    </div>

    <footer className="db-actionbar db-actionbar--extra">
      <p>{work.status === 'done' ? 'This work is complete.' : 'No action is needed from you.'}</p>
      {work.link && onOpenLink && <button type="button" className="db-btn db-btn--ghost" onClick={onOpenLink}>
        {work.linkLabel ?? 'Open'} <ArrowRight size={15} aria-hidden="true" />
      </button>}
    </footer>
  </article>;
}
