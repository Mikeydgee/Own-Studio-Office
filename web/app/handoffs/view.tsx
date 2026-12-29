'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowRight, CircleAlert, Lock } from 'lucide-react';
import { HandoffThread } from './panel';
import { HopDialog } from './hop-dialog';
import {
  groupHandoffs, handoffChainState, handoffFilterMatches, handoffPrimaryAction, handoffSummary, handoffWhen,
  type Handoff, type HandoffFilter, type HandoffTaskPreview
} from '../../lib/handoffs';
import { team } from '../../lib/studio';
import './handoffs.css';

const filters: { id: Exclude<HandoffFilter, 'all'>; label: string }[] = [
  { id: 'open', label: 'Open' },
  { id: 'through-michael', label: 'Through Michael' },
  { id: 'direct', label: 'Direct exceptions' }
];

export function HandoffsView({ handoffs, unavailable, owner, tasks, tasksUnavailable, initialHopId, initialChainId }: {
  handoffs: Handoff[];
  unavailable?: boolean;
  owner?: boolean;
  tasks?: Record<string, HandoffTaskPreview>;
  tasksUnavailable?: boolean;
  initialHopId?: string | null;
  initialChainId?: string | null;
}) {
  const summary = handoffSummary(handoffs);
  const chains = groupHandoffs(handoffs).map((chain) => ({
    chain,
    state: handoffChainState(chain.rows, tasks ? { tasks, unavailable: tasksUnavailable } : undefined)
  }));
  const initialSelected = initialHopId ? handoffs.find((row) => row.id === initialHopId) ?? null : null;
  const [selected, setSelected] = useState<Handoff | null>(initialSelected);
  const [filter, setFilter] = useState<HandoffFilter>('all');
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    const initial = new Set<string>();
    if (initialChainId) initial.add(initialChainId);
    if (initialSelected) initial.add(initialSelected.chain_id);
    if (!initial.size && chains[0]) initial.add(chains[0].chain.chainId);
    return initial;
  });

  useEffect(() => {
    const syncFromUrl = () => {
      const params = new URLSearchParams(window.location.search);
      const hop = params.get('hop');
      setSelected(hop ? handoffs.find((row) => row.id === hop) ?? null : null);
      const chain = params.get('chain');
      if (chain) setExpanded((current) => current.has(chain) ? current : new Set(current).add(chain));
    };
    window.addEventListener('popstate', syncFromUrl);
    return () => window.removeEventListener('popstate', syncFromUrl);
  }, [handoffs]);

  const openHop = (row: Handoff) => {
    setSelected(row);
    const params = new URLSearchParams(window.location.search);
    params.set('hop', row.id);
    params.delete('chain');
    const query = params.toString();
    window.history.pushState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`);
  };

  const closeHop = () => {
    setSelected(null);
    const params = new URLSearchParams(window.location.search);
    params.delete('hop');
    const query = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`);
  };

  const toggleChain = (chainId: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(chainId)) next.delete(chainId);
      else next.add(chainId);
      return next;
    });
  };

  const shown = chains.filter(({ chain }) => handoffFilterMatches(chain.rows, filter));
  const activeFilter = filters.find((item) => item.id === filter);
  const selectedChain = selected
    ? chains.find(({ chain }) => chain.chainId === selected.chain_id)?.chain.rows ?? [selected]
    : [];

  return <>
    <header className="page-heading">
      <div><p className="eyebrow">Agent communication</p><h1>Handoffs<span className="period">.</span></h1>
        <p>Who sent work, who has it now, what it carries and what happens next. Michael is the default route.</p></div>
      <Link className="button secondary" href="/?filter=review#work-queue">Open Today work</Link>
    </header>

    {unavailable && <p className="notice" role="alert">
      Handoffs could not be loaded. Check the database migration, then refresh. The figures show a dash until the records load.
    </p>}

    <section className="handoff-figures" aria-label="Handoff summary and filters">
      <button type="button" className="handoff-figure" aria-pressed={filter === 'all'} disabled={unavailable}
        onClick={() => setFilter('all')}>
        <span>Messages</span>
        <strong>{unavailable ? '—' : summary.messages}</strong>
        <small>{filter === 'all' ? 'Showing all chains' : 'Show all chains'}</small>
      </button>
      {filters.map(({ id, label }) => {
        const value = id === 'open' ? summary.open : id === 'through-michael' ? summary.throughMichael : summary.direct;
        return <button type="button" key={id} className="handoff-figure" aria-pressed={filter === id} disabled={unavailable}
          onClick={() => setFilter((current) => current === id ? 'all' : id)}>
          <span>{label}</span>
          <strong>{unavailable ? '—' : value}</strong>
          <small>{filter === id ? 'Showing this view' : 'Filter chains'}</small>
        </button>;
      })}
      <div><span>Longest chain</span><strong>{unavailable ? '—' : summary.longestChain}</strong><small>Hops in one chain</small></div>
    </section>

    <section className="handoff-guide panel">
      <div><p className="eyebrow">Routing rule</p><h2>Michael joins the dots.</h2></div>
      <ul className="handoff-rule-list">
        <li><b>To Michael:</b> no reason needed. Michael decides who acts next.</li>
        <li><b>From Michael:</b> direct routing is allowed without a reason.</li>
        <li><b>Direct to another agent:</b> record an exception reason of 8 to 400 characters.</li>
        <li><b>Finance chains</b> stay owner-only and never auto-route.</li>
      </ul>
    </section>

    <div className="handoff-board-head">
      <div><p className="eyebrow">Chains</p><h2>Work in motion</h2></div>
      <div className="handoff-board-meta">
        <span>{unavailable ? 'Records unavailable' : `${shown.length} of ${chains.length} ${chains.length === 1 ? 'chain' : 'chains'}${activeFilter ? ` · ${activeFilter.label}` : ''}`}</span>
        {filter !== 'all' && <button type="button" className="handoff-toggle" onClick={() => setFilter('all')}>Show all chains</button>}
      </div>
    </div>

    {!handoffs.length && !unavailable
      ? <section className="panel handoff-view-empty">
        <p className="eyebrow">No handoffs yet</p>
        <h3>Agents have not passed work yet.</h3>
        <p className="handoff-summary">Open a task on Today, write the next step and send it to Michael or another agent. Each hop appears here with its route, shared data and status.</p>
        <Link className="handoff-task-link" href="/?filter=review#work-queue">Open Today work <ArrowRight size={13} aria-hidden /></Link>
      </section>
      : shown.length === 0
        ? <section className="panel handoff-view-empty">
          <h3>{unavailable && !handoffs.length ? 'Nothing could be loaded.' : 'No chains match this filter.'}</h3>
          <p className="handoff-summary">{unavailable && !handoffs.length
            ? 'Refresh when the database is ready. No handoff state is guessed while records are missing.'
            : 'Clear the filter to see every chain.'}</p>
          {filter !== 'all' && <button type="button" className="handoff-toggle" onClick={() => setFilter('all')}>Show all chains</button>}
        </section>
        : <div className="handoff-chains">
          {shown.map(({ chain, state }) => {
            const latest = state.latest;
            const open = expanded.has(chain.chainId);
            const primary = handoffPrimaryAction(latest);
            const hopsLabel = `${state.hops} ${state.hops === 1 ? 'hop' : 'hops'}`;
            const to = team[state.to]?.name ?? state.to;
            const where = state.status === 'completed'
              ? `finished by ${to}`
              : state.status === 'blocked'
                ? 'blocked'
                : state.holder
                  ? `with ${team[state.holder]?.name ?? state.holder} now`
                  : state.statusLabel;
            return <article className="panel handoff-chain" id={`chain-${chain.chainId}`} data-state={state.status} key={chain.chainId}>
              <div className="handoff-chain-head">
                <div className="handoff-chain-top">
                  <ol className="handoff-route" aria-label="Handoff route">
                    {state.route.map((agent, index) => <li key={`${agent}-${index}`}>{team[agent]?.name ?? agent}</li>)}
                  </ol>
                  <span className="handoff-status" data-status={state.status}>{state.statusLabel}</span>
                  {state.ownerOnly && <span className="handoff-badge" data-tone="owner">
                    <Lock size={11} aria-hidden /> {state.finance ? 'Finance · owner only' : 'Owner only'}
                  </span>}
                </div>
                <h3>{state.subject}</h3>
                <p className="handoff-summary">
                  Hop {latest.hop} of {state.hops} · Sent by {team[state.from]?.name ?? state.from} on {handoffWhen(state.startedAt)} · {where} · Carries {state.carries}
                </p>
                {state.blockedReason && <p className="handoff-blocked" role="status">
                  <CircleAlert size={15} aria-hidden />
                  <span><strong>Blocked.</strong> {state.blockedReason}</span>
                </p>}
                <p className="handoff-next"><strong>Next step</strong><span>{state.nextStep}</span></p>
                {state.ownerOnly && <p className="handoff-field-hint">
                  {state.finance
                    ? 'Finance chain · owner only. Staff cannot open this chain.'
                    : 'This chain belongs to an owner-only task. Staff cannot see it.'}
                </p>}
                <div className="handoff-chain-actions">
                  {primary && <Link className="handoff-task-link" href={primary.href}>
                    {primary.label} <ArrowRight size={13} aria-hidden />
                  </Link>}
                  <button type="button" className="handoff-open-hop" onClick={() => openHop(latest)}>View latest hop</button>
                  <button type="button" className="handoff-toggle" aria-expanded={open} aria-controls={`hops-${chain.chainId}`}
                    onClick={() => toggleChain(chain.chainId)}>{open ? `Hide ${hopsLabel}` : `Show ${hopsLabel}`}</button>
                  {owner && state.finance && <Link className="text-link" href="/finance">Open owner finance</Link>}
                </div>
              </div>
              <div className="handoff-hops" id={`hops-${chain.chainId}`} hidden={!open}>
                <HandoffThread rows={chain.rows} onOpenHop={openHop} tasks={tasks} tasksUnavailable={tasksUnavailable} />
              </div>
            </article>;
          })}
        </div>}

    <HopDialog row={selected} chain={selectedChain} tasks={tasks} tasksUnavailable={tasksUnavailable} onClose={closeHop} />
  </>;
}
