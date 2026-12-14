import { HandoffMap } from './map';
import { HandoffThread } from './panel';
import { groupHandoffs, handoffSummary, type Handoff, type HandoffMapTasks } from '../../lib/handoffs';
import type { TaskQuestion } from '../../lib/task-questions';
import { team } from '../../lib/studio';

export function HandoffsView({ handoffs, tasks, questions = [], unavailable }: {
  handoffs: Handoff[]; tasks: HandoffMapTasks; questions?: TaskQuestion[]; unavailable?: boolean;
}) {
  const summary = handoffSummary(handoffs);
  const chains = groupHandoffs(handoffs);
  return <>
    <header className="page-heading">
      <div><p className="eyebrow">Agent communication</p><h1>Handoffs<span className="period">.</span></h1>
        <p>Work and data moving between the studio agents. Michael is the default route.</p></div>
    </header>
    {unavailable && <p className="notice" role="alert">Handoffs could not be loaded. Check the database migration, then refresh.</p>}
    <section className="handoff-figures" aria-label="Handoff summary">
      <div><span>Messages</span><strong>{unavailable ? '—' : summary.messages}</strong></div>
      <div><span>Open</span><strong>{unavailable ? '—' : summary.open}</strong></div>
      <div><span>Through Michael</span><strong>{unavailable ? '—' : summary.throughMichael}</strong></div>
      <div><span>Direct exceptions</span><strong>{unavailable ? '—' : summary.direct}</strong></div>
      <div><span>Longest chain</span><strong>{unavailable ? '—' : summary.longestChain}</strong></div>
    </section>
    <section className="handoff-guide panel">
      <div><p className="eyebrow">Routing rule</p><h2>Michael joins the dots.</h2></div>
      <p>Every agent can send a handoff from a task. The default recipient is Michael, who can pass it on. An agent may send directly to another agent only when the exception reason is recorded. Each hop creates a task for the receiver, carries the message and its data, and continues the same chain.</p>
    </section>
    {(handoffs.length > 0 || questions.length > 0) && <section className="panel handoff-map-panel" aria-labelledby="handoff-map-title">
      <div className="panel-heading"><div><p className="eyebrow">Request map</p><h2 id="handoff-map-title">Where each request went</h2></div></div>
      <div className="handoff-map-body">
        <p className="muted">Each origin is one request. A route is one path through the desks. The label at the end says if the work is back, still out, or back in parts. A dashed information request is a question waiting on Michael; it is not a handoff.</p>
        <HandoffMap rows={handoffs} tasks={tasks} questions={questions} />
      </div>
    </section>}
    {!handoffs.length && !questions.length && !unavailable &&
      <p className="empty">No handoffs yet. Open a task on Today and send it to the next agent.</p>}
    {chains.length > 0 && <div className="handoff-chains">
        {chains.map((chain, index) => {
          const first = chain.rows[0];
          const last = chain.rows[chain.rows.length - 1];
          return <details className="panel handoff-chain" key={chain.chainId} open={index === 0}>
            <summary>
              <span><b>{first?.subject}</b><small>{team[first.from_agent].name} → {team[last.to_agent].name} · {chain.rows.length} {chain.rows.length === 1 ? 'hop' : 'hops'}</small></span>
              <span className="handoff-status" data-status={last.status}>{last.status === 'completed' ? 'Complete' : 'Open'}</span>
            </summary>
            <HandoffThread rows={chain.rows} />
          </details>;
        })}
      </div>}
  </>;
}
