'use client';

import Link from 'next/link';
import { Fragment, useEffect, useRef, useState } from 'react';
import { ArrowRight, CircleAlert, Copy, Lock, X } from 'lucide-react';
import {
  handoffHopState, handoffPayloadFacts, handoffPrimaryAction, handoffRoute, handoffTaskLinks,
  handoffTaskLookup, handoffWhen,
  type Handoff, type HandoffTaskPreview
} from '../../lib/handoffs';
import { team, ukDate } from '../../lib/studio';
import './handoffs.css';

const taskStatusLabel: Record<string, string> = {
  queued: 'In queue',
  running: 'In progress',
  review: 'Needs review',
  done: 'Complete',
  failed: 'Check needed'
};

function TaskCard({ heading, id, preview, href, missingText, unavailableText }: {
  heading: string;
  id: string | null;
  preview: HandoffTaskPreview | null;
  href: string | null;
  missingText: string;
  unavailableText: string;
}) {
  return <div className="handoff-task-card">
    <h4>{heading}</h4>
    {!id
      ? <><strong>Task removed</strong><small>{missingText}</small></>
      : preview
        ? <>
          <strong>{preview.title}</strong>
          <small>
            {team[preview.agent]?.name ?? preview.agent} · {taskStatusLabel[preview.status] ?? preview.status}
            {preview.due_at ? ` · Review by ${ukDate.format(new Date(preview.due_at))}` : ''}
          </small>
          {href && <Link className="text-link" href={href}>Open in Today <ArrowRight size={13} aria-hidden /></Link>}
        </>
        : <>
          <strong>Task {id.slice(0, 8)}…</strong>
          <small>{unavailableText}</small>
          {href && <Link className="text-link" href={href}>Open in Today <ArrowRight size={13} aria-hidden /></Link>}
        </>}
  </div>;
}

export function HopDialog({ row, chain = [], currentTaskId, task, tasks, tasksUnavailable, onClose }: {
  row: Handoff | null;
  chain?: Handoff[];
  currentTaskId?: string;
  task?: HandoffTaskPreview | null;
  tasks?: Record<string, HandoffTaskPreview>;
  tasksUnavailable?: boolean;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (row && !dialog.open) {
      setCopied('idle');
      dialog.showModal();
    } else if (!row && dialog.open) {
      dialog.close();
    }
  }, [row]);

  const requestClose = () => {
    if (dialogRef.current?.open) dialogRef.current.close();
    onClose();
  };

  const previewLookup = tasks ? { tasks, unavailable: tasksUnavailable } : undefined;
  const lookup = row ? handoffTaskLookup(row, previewLookup) : 'none';
  const info = row ? handoffRoute(row) : null;
  const hop = row ? handoffHopState(row, lookup) : null;
  const facts = row ? handoffPayloadFacts(row.payload, 6) : null;
  const raw = row ? JSON.stringify(row.payload ?? {}, null, 2) : '';
  const primary = row ? handoffPrimaryAction(row, currentTaskId) : null;
  const otherLinks = row ? handoffTaskLinks(row, currentTaskId).filter((link) => link.href !== primary?.href) : [];
  const ordered = row && chain.length
    ? [...chain].sort((a, b) => a.hop - b.hop || a.created_at.localeCompare(b.created_at))
    : row ? [row] : [];
  const previewFor = (id: string | null): HandoffTaskPreview | null => {
    if (!id) return null;
    if (task && task.id === id) return task;
    return tasks?.[id] ?? null;
  };
  const ownerOnly = row ? row.sensitive || row.from_agent === 'oscar' || row.to_agent === 'oscar' : false;
  const finance = row ? row.from_agent === 'oscar' || row.to_agent === 'oscar' : false;

  async function copyData() {
    if (!row) return;
    try {
      if (!navigator.clipboard) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(raw);
      setCopied('copied');
    } catch {
      setCopied('failed');
    }
  }

  return <dialog
    ref={dialogRef}
    className="handoff-dialog"
    aria-labelledby={row ? 'handoff-dialog-title' : undefined}
    onClose={() => { if (row) onClose(); }}
    onClick={(event) => { if (event.target === dialogRef.current) requestClose(); }}
  >
    {row && info && hop && facts && <div className="handoff-dialog-body">
      <header className="handoff-dialog-head">
        <div>
          <p className="eyebrow">
            Hop {row.hop}{ordered.length > 1 ? ` of ${ordered.length}` : ''} · {team[row.from_agent]?.name ?? row.from_agent} → {team[row.to_agent]?.name ?? row.to_agent}
          </p>
          <h2 id="handoff-dialog-title">{row.subject}</h2>
          <div className="handoff-dialog-meta">
            <span className="handoff-status" data-status={hop.status}>{hop.statusLabel}</span>
            <time dateTime={row.created_at}>{handoffWhen(row.created_at)}</time>
            {ownerOnly && <span className="handoff-badge" data-tone="owner">
              <Lock size={11} aria-hidden /> {finance ? 'Finance · owner only' : 'Owner only'}
            </span>}
          </div>
        </div>
        <button type="button" className="handoff-dialog-close" aria-label="Close hop details" onClick={requestClose}>
          <X size={18} aria-hidden />
        </button>
      </header>

      <section className="handoff-dialog-section" aria-labelledby="handoff-rule-heading">
        <h3 id="handoff-rule-heading">Routing rule</h3>
        <div className="handoff-badges">
          <span className="handoff-badge" data-tone={info.kind === 'direct-exception' ? 'exception' : 'rule'}>{info.label}</span>
          {ownerOnly && <span className="handoff-badge" data-tone="owner">
            {finance ? 'Finance handoff' : 'Owner-only task'}
          </span>}
        </div>
        <p className="handoff-summary">{info.rule}</p>
        {info.exceptionReason && info.kind !== 'direct-exception' && <p className="handoff-reason">
          <b>Note:</b> {info.exceptionReason}
        </p>}
        {info.ruleBroken && <p className="handoff-blocked" role="alert">
          <CircleAlert size={15} aria-hidden />
          <span><strong>Rule not met.</strong> A direct handoff needs a recorded exception reason. Check this chain with the owner.</span>
        </p>}
        {ownerOnly && <p className="handoff-field-hint">
          {finance
            ? 'Finance chains are owner-only. Staff cannot open or receive this chain.'
            : 'This chain belongs to an owner-only task. Staff cannot see it.'}
        </p>}
      </section>

      <section className="handoff-dialog-section" aria-labelledby="handoff-next-heading">
        <h3 id="handoff-next-heading">What happens next</h3>
        <p className="handoff-dialog-lead">
          {hop.status === 'completed'
            ? 'Complete. No one is waiting on this hop.'
            : hop.status === 'blocked'
              ? 'Blocked. The next step cannot happen until the receiving task is fixed.'
              : hop.holder
                ? `${team[hop.holder]?.name ?? hop.holder} must act next.`
                : 'Waiting for the next step.'}
        </p>
        <p className="handoff-summary">{hop.nextStep}</p>
        {hop.blockedReason && <p className="handoff-blocked" role="status">
          <CircleAlert size={15} aria-hidden />
          <span><strong>Blocked.</strong> {hop.blockedReason}</span>
        </p>}
        {ordered.length > 1 && <p className="handoff-field-hint">
          Hop {row.hop} of {ordered.length}. Chain started by {team[ordered[0].from_agent]?.name ?? ordered[0].from_agent} on {handoffWhen(ordered[0].created_at)}.
        </p>}
      </section>

      <section className="handoff-dialog-section" aria-labelledby="handoff-message-heading">
        <h3 id="handoff-message-heading">Message</h3>
        <p className="handoff-dialog-message">{row.message}</p>
      </section>

      <section className="handoff-dialog-section" aria-labelledby="handoff-data-heading">
        <h3 id="handoff-data-heading">Shared data</h3>
        {facts.empty
          ? <p className="handoff-summary">No shared data was sent with this hop.</p>
          : <>
            <dl className="handoff-facts">
              {facts.facts.map((fact) => <Fragment key={fact.key}>
                <dt>{fact.key}</dt>
                <dd>{fact.value}</dd>
              </Fragment>)}
            </dl>
            {facts.more > 0 && <p className="handoff-field-hint">
              +{facts.more} more {facts.more === 1 ? 'field' : 'fields'} in the full data.
            </p>}
            <div className="handoff-data-row">
              <details className="handoff-data">
                <summary>Full data ({facts.total} {facts.total === 1 ? 'field' : 'fields'})</summary>
                <pre>{raw}</pre>
              </details>
              <button type="button" className="handoff-copy" onClick={copyData}>
                <Copy size={13} aria-hidden /> {copied === 'copied' ? 'Copied' : 'Copy JSON'}
              </button>
            </div>
            <span className="handoff-copy-status" role="status" aria-live="polite">
              {copied === 'copied'
                ? 'Shared data copied to clipboard.'
                : copied === 'failed'
                  ? 'Could not copy automatically. Open the full data and copy it by hand.'
                  : ''}
            </span>
          </>}
      </section>

      <section className="handoff-dialog-section" aria-labelledby="handoff-tasks-heading">
        <h3 id="handoff-tasks-heading">Tasks on Today</h3>
        <div className="handoff-task-grid">
          <TaskCard heading="Source task" id={row.source_task_id} preview={previewFor(row.source_task_id)}
            href={row.source_task_id && row.source_task_id !== currentTaskId ? `/?task=${row.source_task_id}#review` : null}
            missingText="The task that sent this hop was removed later."
            unavailableText={tasksUnavailable
              ? 'Task previews could not be loaded right now. Open the task on Today to see it.'
              : 'The source task is not available. It may have been removed.'} />
          <TaskCard heading="Receiving task" id={row.task_id} preview={previewFor(row.task_id)}
            href={row.task_id && row.task_id !== currentTaskId ? `/?task=${row.task_id}#review` : null}
            missingText="The receiving task was removed. Send the handoff again from the source task."
            unavailableText={tasksUnavailable
              ? 'Task previews could not be loaded right now. Open the task on Today to see it.'
              : 'The receiving task is not available. It may have been removed.'} />
        </div>
      </section>

      <footer className="handoff-dialog-actions">
        <div className="handoff-dialog-links">
          {primary && <Link className="handoff-task-link" href={primary.href}>
            {primary.label} <ArrowRight size={13} aria-hidden />
          </Link>}
          {otherLinks.map((link) => <Link key={link.href} className="text-link" href={link.href}>{link.label}</Link>)}
        </div>
        <button type="button" className="button secondary handoff-dialog-done" onClick={requestClose}>Close</button>
      </footer>
    </div>}
  </dialog>;
}
