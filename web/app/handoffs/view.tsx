'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowRight, CircleAlert, Lock } from 'lucide-react';
import { SectionTabs } from '../daybook/SectionTabs';
import {
  handoffChainState, handoffFilterMatches, handoffMapSections, handoffSummary,
  handoffGroupTask, handoffOutcome, handoffRequestSummary,
  type Handoff, type HandoffFilter, type HandoffMapTasks
} from '../../lib/handoffs';
import { team } from '../../lib/studio';
import type { TaskQuestion } from '../../lib/task-questions';
import { HandoffMap } from './map';
import { EmailOutcome } from './email-outcome';
import { DocumentWindow } from './document-window';
import { HopDialog } from './hop-dialog';
import './handoffs.css';

const hubName = team.michael.name;

const filters: { id: Exclude<HandoffFilter, 'all'>; label: string }[] = [
  { id: 'open', label: 'Open' },
  { id: 'through-michael', label: `Through ${hubName}` },
  { id: 'direct', label: 'Direct exceptions' }
];

/**
 * The handoff page is the map, the action still needed, or the outcome.
 * The figures filter requests, and each request opens its latest hop in a dialog.
 */
export function HandoffsView({ handoffs, tasks, questions = [], owner, unavailable, tasksUnavailable, initialHopId, initialChainId }: {
  handoffs: Handoff[]; tasks: HandoffMapTasks; questions?: TaskQuestion[];
  owner: boolean; unavailable?: boolean; tasksUnavailable?: boolean;
  initialHopId?: string | null; initialChainId?: string | null;
}) {
  const sections = handoffMapSections(handoffs, tasks, questions);
  const summary = handoffSummary(handoffs);
  const hasMap = handoffs.length > 0 || questions.length > 0;
  const [filter, setFilter] = useState<HandoffFilter>('all');
  const initialSelected = initialHopId ? handoffs.find((row) => row.id === initialHopId) ?? null : null;
  const [selected, setSelected] = useState<Handoff | null>(initialSelected);

  useEffect(() => {
    const syncFromUrl = () => {
      const params = new URLSearchParams(window.location.search);
      const hop = params.get('hop');
      setSelected(hop ? handoffs.find((row) => row.id === hop) ?? null : null);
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

  const shown = sections.filter(({ group }) => {
    if (filter === 'all') return true;
    const rows = group.branches.flatMap((branch) => branch.rows);
    return rows.length > 0 && handoffFilterMatches(rows, filter);
  });
  const filteredRows = filter === 'all'
    ? handoffs
    : shown.flatMap(({ group }) => group.branches.flatMap((branch) => branch.rows));
  const filteredQuestions = filter === 'all'
    ? questions
    : shown.flatMap(({ questions: groupQuestions }) => groupQuestions);
  const activeFilter = filters.find((item) => item.id === filter);
  const mapVisible = hasMap && (filter === 'all' || filteredRows.length > 0 || filteredQuestions.length > 0);
  const selectedChainRows = selected ? handoffs.filter((row) => row.chain_id === selected.chain_id) : [];

  return <>
    <header className="page-heading">
      <div><p className="eyebrow">Agent communication</p><h1>Handoffs<span className="period" aria-hidden="true" /></h1>
        <p>The map, the action still needed, or the outcome.</p></div>
    </header>
    <SectionTabs section="work" active="handoffs" owner={owner} />
    {unavailable && <p className="notice" role="alert">Handoffs could not be loaded. Check the database migration, then refresh.</p>}

    <section className="handoff-summary-filters" aria-label="Handoff summary and filters">
      <button type="button" aria-pressed={filter === 'all'} disabled={unavailable} onClick={() => setFilter('all')}>
        <span>Messages</span>
        <strong>{unavailable ? '—' : summary.messages}</strong>
        <small>{filter === 'all' ? 'Showing all requests' : 'Show all requests'}</small>
      </button>
      {filters.map(({ id, label }) => {
        const value = id === 'open' ? summary.open : id === 'through-michael' ? summary.throughMichael : summary.direct;
        return <button type="button" key={id} aria-pressed={filter === id} disabled={unavailable}
          onClick={() => setFilter((current) => current === id ? 'all' : id)}>
          <span>{label}</span>
          <strong>{unavailable ? '—' : value}</strong>
          <small>{filter === id ? 'Showing this view' : 'Filter requests'}</small>
        </button>;
      })}
      <div><span>Longest chain</span><strong>{unavailable ? '—' : summary.longestChain}</strong><small>Hops in one chain</small></div>
    </section>

    {mapVisible && <section className="panel handoff-map-panel" aria-labelledby="handoff-map-title">
      <div className="panel-heading"><div><p className="eyebrow">Task map</p><h2 id="handoff-map-title">How the work travels</h2></div></div>
      <div className="handoff-map-body">
        <HandoffMap rows={filteredRows} tasks={tasks} questions={filteredQuestions} />
      </div>
    </section>}

    {sections.length > 0 && <div className="handoff-board-head">
      <div><p className="eyebrow">Requests</p><h2>Work in motion</h2></div>
      <div className="handoff-board-meta">
        <span>{unavailable ? 'Records unavailable' : `${shown.length} of ${sections.length} ${sections.length === 1 ? 'request' : 'requests'}${activeFilter ? ` · ${activeFilter.label}` : ''}`}</span>
        {filter !== 'all' && <button type="button" className="handoff-toggle" onClick={() => setFilter('all')}>Show all requests</button>}
      </div>
    </div>}

    {!sections.length && !unavailable && <p className="empty">No handoffs yet.</p>}
    {sections.length > 0 && shown.length === 0 && <section className="panel handoff-view-empty">
      <p className="eyebrow">Filter</p>
      <h3>No requests match this filter.</h3>
      <p className="handoff-summary">Clear the filter to see every request.</p>
      <button type="button" className="handoff-toggle" onClick={() => setFilter('all')}>Show all requests</button>
    </section>}
    <div className="handoff-requests">
      {shown.map(({ group, questions: groupQuestions }) => {
        const cardSummary = handoffRequestSummary(group, groupQuestions, tasks);
        const task = handoffGroupTask(group, tasks);
        const outcome = handoffOutcome(task, groupQuestions, owner);
        const waiting = groupQuestions.find((question) => question.status === 'waiting');
        const allRows = group.branches.flatMap((branch) => branch.rows);
        const latestBranch = [...group.branches]
          .sort((a, b) => (a.rows[a.rows.length - 1]?.created_at ?? '').localeCompare(b.rows[b.rows.length - 1]?.created_at ?? ''))
          .pop();
        const latestRow = latestBranch ? latestBranch.rows[latestBranch.rows.length - 1] ?? null : null;
        const chain = latestBranch && latestBranch.rows.length
          ? handoffChainState(latestBranch.rows, { tasks, unavailable: Boolean(tasksUnavailable) })
          : null;
        const finance = allRows.some((row) => row.from_agent === 'oscar' || row.to_agent === 'oscar');
        const ownerOnly = finance || allRows.some((row) => row.sensitive);
        const focused = Boolean(initialChainId && group.branches.some((branch) => branch.chainId === initialChainId));
        const stepsLabel = cardSummary.steps ? ` · ${cardSummary.steps} ${cardSummary.steps === 1 ? 'hop' : 'hops'}` : '';
        return <article className="handoff-request" key={group.key} data-tone={cardSummary.tone} data-focused={focused ? 'true' : undefined}>
          {group.branches.map((branch) => <span key={branch.chainId} id={`chain-${branch.chainId}`} className="handoff-anchor" aria-hidden="true" />)}
          <div className="handoff-request-head">
            <span className="handoff-request-main">
              <strong>{cardSummary.title}</strong>
              <small>{cardSummary.route || 'Question for Robin Banks'}{stepsLabel}</small>
            </span>
            <span className="handoff-request-tags">
              {ownerOnly && <span className="handoff-badge" data-tone="owner">
                <Lock size={11} aria-hidden /> {finance ? 'Finance · owner only' : 'Owner only'}
              </span>}
              {chain?.blockedReason && <span className="handoff-badge" data-tone="exception">Blocked</span>}
              <span className="handoff-state" data-tone={cardSummary.tone}>{cardSummary.label}</span>
            </span>
          </div>
          <div className="handoff-request-body">
            {cardSummary.origin !== cardSummary.title && <p className="handoff-request-origin">
              <span className="muted">Started from</span> {cardSummary.origin}
            </p>}
            {chain && <p className="handoff-next"><strong>Next step</strong><span>{chain.nextStep}</span></p>}
            {chain?.blockedReason && <p className="handoff-blocked" role="status">
              <CircleAlert size={15} aria-hidden />
              <span><strong>Blocked.</strong> {chain.blockedReason}</span>
            </p>}
            {ownerOnly && <p className="handoff-field-hint">
              {finance
                ? 'Finance request · owner only. Staff cannot open this chain.'
                : 'This request belongs to an owner-only task. Staff cannot see it.'}
            </p>}
            {outcome.kind === 'working' && <p className="handoff-outcome handoff-outcome-working">
              <span className="feed-pulse" data-pulse="working" aria-hidden="true" />
              {team[outcome.agent].name} is working on it.
            </p>}
            {outcome.kind === 'action' && <div className="handoff-outcome handoff-outcome-action">
              <div>
                <p className="eyebrow">Action needed</p>
                <strong>{outcome.label}</strong>
                {waiting && <p className="prose">{waiting.question}</p>}
              </div>
              <Link className="button secondary" href={outcome.href}>Open task</Link>
            </div>}
            {outcome.kind === 'internal' && <div className="handoff-outcome handoff-outcome-internal">
              <p className="eyebrow">Internal note · sent to chat</p>
              {outcome.body && <p className="prose handoff-outcome-text">{outcome.body}</p>}
              <div className="handoff-outcome-actions">
                {outcome.chatMessageId
                  ? <Link className="text-link" href={`/ask?chat=${outcome.chatMessageId}`}>Open in chat</Link>
                  : <span className="muted">Waiting for Robin Banks to send the note to chat.</span>}
              </div>
            </div>}
            {outcome.kind === 'email' && <div className="handoff-outcome handoff-outcome-wrap">
              <EmailOutcome taskId={outcome.taskId} recipient={outcome.recipient} subject={outcome.subject}
                body={outcome.body} mailStatus={outcome.mailStatus} canSend={outcome.canSend} />
            </div>}
            {outcome.kind === 'document' && <div className="handoff-outcome handoff-outcome-wrap">
              <DocumentWindow title={outcome.title} body={outcome.body} />
            </div>}
            {outcome.kind === 'result' && <div className="handoff-outcome handoff-outcome-wrap">
              <p className="eyebrow">Outcome</p>
              <p className="prose handoff-outcome-text">{outcome.body}</p>
            </div>}
            {outcome.kind === 'none' && <p className="handoff-outcome muted">Nothing further to show.</p>}
            <div className="handoff-outcome-actions">
              {task && <Link className="text-link" href={`/?task=${task.id}#review`}>Open task</Link>}
              {latestRow && <button type="button" className="handoff-open-hop" onClick={() => openHop(latestRow)}>View latest hop</button>}
              {owner && finance && <Link className="text-link" href="/finance">Open owner finance</Link>}
            </div>
          </div>
        </article>;
      })}
    </div>

    <HopDialog row={selected} chain={selectedChainRows} tasks={tasks} tasksUnavailable={tasksUnavailable} onClose={closeHop} />
  </>;
}
