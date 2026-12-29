'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ArrowRight, CircleAlert, Lock } from 'lucide-react';
import { HandoffForm } from './handoff-form';
import { HopDialog } from './hop-dialog';
import {
  defaultHandoffPayload, groupHandoffs, handoffCarries, handoffChainState, handoffHopState,
  handoffOutgoingState, handoffPrimaryAction, handoffRoute, handoffSummary, handoffWhen,
  type Handoff, type HandoffTaskPreview
} from '../../lib/handoffs';
import { team, type Task } from '../../lib/studio';

function HopCard({ row, currentTaskId, onOpen }: {
  row: Handoff; currentTaskId?: string; onOpen: () => void;
}) {
  const info = handoffRoute(row);
  const hop = handoffHopState(row);
  const primary = handoffPrimaryAction(row, currentTaskId);
  const from = team[row.from_agent]?.name ?? row.from_agent;
  const to = team[row.to_agent]?.name ?? row.to_agent;
  const where = hop.status === 'completed'
    ? `finished by ${to}`
    : hop.status === 'accepted'
      ? `with ${to} now`
      : hop.status === 'queued'
        ? `queued for ${to}`
        : `blocked on ${to}`;
  return <li className="handoff-row handoff-hop" data-state={hop.status}>
    <div className="handoff-meta">
      <span>Hop {row.hop}</span>
      <span>{from} → {to}</span>
      <span className="handoff-status" data-status={hop.status}>{hop.statusLabel}</span>
      <time dateTime={row.created_at}>{handoffWhen(row.created_at)}</time>
    </div>
    <strong>{row.subject}</strong>
    <div className="handoff-badges">
      <span className="handoff-badge" data-tone={info.kind === 'direct-exception' ? 'exception' : 'rule'}>{info.label}</span>
      {row.sensitive && <span className="handoff-badge" data-tone="owner"><Lock size={11} aria-hidden /> Owner only</span>}
    </div>
    <p className="handoff-summary">
      From {from} · {where} · Carries {handoffCarries(row.payload)}
    </p>
    {info.kind === 'direct-exception' && <p className="handoff-reason">
      <b>Exception reason:</b> {info.exceptionReason ?? 'Not recorded'}
    </p>}
    {hop.blockedReason && <p className="handoff-blocked" role="status">
      <CircleAlert size={15} aria-hidden />
      <span><strong>Blocked.</strong> {hop.blockedReason}</span>
    </p>}
    <p className="handoff-next"><strong>Next step</strong><span>{hop.nextStep}</span></p>
    <div className="handoff-hop-actions">
      {primary && <Link className="handoff-task-link" href={primary.href}>
        {primary.label} <ArrowRight size={13} aria-hidden />
      </Link>}
      <button type="button" className="handoff-open-hop" onClick={onOpen}>View hop details</button>
    </div>
  </li>;
}

export function HandoffThread({ rows, currentTaskId, onOpenHop, tasks, tasksUnavailable }: {
  rows: Handoff[];
  currentTaskId?: string;
  onOpenHop?: (row: Handoff) => void;
  tasks?: Record<string, HandoffTaskPreview>;
  tasksUnavailable?: boolean;
}) {
  const [ownHop, setOwnHop] = useState<Handoff | null>(null);
  const open = onOpenHop ?? setOwnHop;
  return <>
    <ol className="handoff-thread">
      {rows.map((row) => <HopCard key={row.id} row={row} currentTaskId={currentTaskId} onOpen={() => open(row)} />)}
    </ol>
    {!onOpenHop && <HopDialog row={ownHop} chain={rows} currentTaskId={currentTaskId}
      tasks={tasks} tasksUnavailable={tasksUnavailable} onClose={() => setOwnHop(null)} />}
  </>;
}

export function HandoffPanel({ task, handoffs, owner }: {
  task: Task; handoffs: Handoff[]; owner: boolean;
}) {
  const [selected, setSelected] = useState<Handoff | null>(null);
  const summary = handoffSummary(handoffs);
  const grouped = handoffs.length ? groupHandoffs(handoffs)[0] : null;
  const chainRows = grouped?.rows ?? handoffs;
  const chain = grouped ? handoffChainState(grouped.rows) : null;
  const outgoing = handoffOutgoingState(task, handoffs);
  const payload = JSON.stringify(defaultHandoffPayload(task), null, 2);
  const canSend = task.status !== 'running';
  const financeOnly = task.agent === 'oscar' && !owner;
  const showForm = canSend && outgoing.canSend && !financeOnly;
  const taskPreview: HandoffTaskPreview = {
    id: task.id, title: task.title, status: task.status, agent: task.agent, due_at: task.due_at
  };
  return <details className="mail handoff-panel" open={handoffs.length > 0}>
    <summary>Agent handoffs{handoffs.length ? ` · ${summary.open} open across ${summary.messages} ${summary.messages === 1 ? 'hop' : 'hops'}` : ''}</summary>
    {chain
      ? <>
        <div className="handoff-panel-line">
          <p className="handoff-panel-status">
            <span className="handoff-status" data-status={chain.status}>{chain.statusLabel}</span>
            <span>{chain.status === 'completed'
              ? 'No one is waiting on this chain.'
              : chain.status === 'blocked'
                ? 'A task is missing from this chain.'
                : `Waiting on ${chain.waitingOn}.`}</span>
            {chain.ownerOnly && <span className="handoff-badge" data-tone="owner">
              <Lock size={11} aria-hidden /> {chain.finance ? 'Finance · owner only' : 'Owner only'}
            </span>}
          </p>
          <ol className="handoff-route" aria-label="Handoff route">
            {chain.route.map((agent, index) => <li key={`${agent}-${index}`}>{team[agent]?.name ?? agent}</li>)}
          </ol>
          <p className="handoff-next"><strong>Next step</strong><span>{chain.nextStep}</span></p>
        </div>
        <div className="handoff-panel-links">
          <Link className="text-link" href={`/handoffs?chain=${chain.chainId}#chain-${chain.chainId}`}>
            Open this chain in Handoffs <ArrowRight size={13} aria-hidden />
          </Link>
          {owner && chain.finance && <Link className="text-link" href="/finance">Open owner finance</Link>}
        </div>
        {chain.ownerOnly && <p className="handoff-field-hint">
          {chain.finance
            ? 'Finance chains stay owner-only. Staff cannot see this chain or its tasks.'
            : 'This chain belongs to an owner-only task. Staff cannot see it.'}
        </p>}
      </>
      : <p className="muted">No handoffs yet. Send this task to the agent who should act next.</p>}
    {handoffs.length > 0 && <HandoffThread rows={handoffs} currentTaskId={task.id} onOpenHop={setSelected} />}
    {showForm
      ? <HandoffForm task={task} owner={owner} defaultPayload={payload} />
      : canSend
        ? (financeOnly
          ? <p className="handoff-panel-note">Finance handoffs are owner-only.</p>
          : <p className="handoff-blocked" role="status">
            <CircleAlert size={15} aria-hidden />
            <span><strong>Handoff blocked.</strong> {outgoing.reason}</span>
          </p>)
        : <p className="handoff-panel-note">This task is being drafted. Sending a handoff is available when the draft is ready.</p>}
    <HopDialog row={selected} chain={chainRows} currentTaskId={task.id} task={taskPreview}
      onClose={() => setSelected(null)} />
  </details>;
}
