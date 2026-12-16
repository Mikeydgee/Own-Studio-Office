import Link from 'next/link';
import { CircleAlert } from 'lucide-react';
import { expenseStatuses, formatExpensePounds, type Expense } from '../../lib/finance';
import { showProjectDate, type Project } from '../../lib/project';
import { decisionKinds, decisionOutcomes } from '../../lib/project-decisions';
import { sourcingStatusLabel, type SourcingItem } from '../../lib/sourcing';
import { decisionHistoryEntry, projectCostLinks, projectDecisionHistoryHref, projectDecisionHref, projectStatusContext,
  type ProjectBlocker, type ProjectOutcome } from './project-context-data';
import style from './project-context.module.css';

const localTime = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London'
});
export const decisionHistorySize = 5;
export const projectCostListSize = 4;

export type ProjectExpenseRow = Pick<Expense, 'id' | 'supplier' | 'document_date' | 'amount_pence' | 'status'>;
export type ProjectOrderRow = Pick<SourcingItem, 'id' | 'title' | 'supplier' | 'status' | 'order_ref' | 'expected_on' | 'delivery_confirmed_on'>;

const statusLabel = { active: 'Active', paused: 'Paused', completed: 'Completed' } as const;

export function ProjectStatusOverview({ project, blockers }: { project: Project; blockers: ProjectBlocker[] | null }) {
  const { stage, milestone, blocker } = projectStatusContext(project, blockers);
  return <section className={`panel ${style.contextPanel}`} aria-labelledby="project-status-title">
    <div className="panel-heading">
      <h2 id="project-status-title">Project status</h2>
      <span className="status" data-status={project.status === 'completed' ? 'done' : project.status === 'paused' ? 'attention' : undefined}>
        {statusLabel[project.status]}
      </span>
    </div>
    <dl className={`project-card-body ${style.statusGrid}`}>
      <div><dt>Recorded stage</dt><dd>{stage ?? 'Not recorded'}</dd></div>
      <div><dt>Recorded progress</dt><dd className="project-progress">
        <span>{project.progress}%</span>
        <progress max={100} value={project.progress} aria-label="Recorded project progress" />
      </dd></div>
      <div><dt>{milestone?.label ?? (project.status === 'completed' ? 'Completed on' : 'Target completion')}</dt>
        <dd>{milestone ? <time dateTime={milestone.date}>{showProjectDate(milestone.date)}</time> : 'Not recorded'}</dd>
      </div>
    </dl>
    <div className={style.blocker}>
      <div>
        <h3>Work blockers</h3>
        {blocker.state === 'recorded'
          ? <><strong className={style.blockedTitle}><CircleAlert size={16} aria-hidden />
              <Link className="text-link" href={projectDecisionHref(project.id, blocker.decision.id)}>{blocker.decision.title}</Link>
            </strong>
            <p>{blocker.decision.detail.length > 180 ? `${blocker.decision.detail.slice(0, 177).trimEnd()}…` : blocker.decision.detail}</p>
            <p>{blocker.decision.needed_by ? `Needed by ${showProjectDate(blocker.decision.needed_by)}` : 'No decision deadline recorded'}</p></>
          : <p>{blocker.state === 'unavailable' ? 'Blocking decisions could not be checked.' : 'No open decision is marked as blocking work.'}</p>}
      </div>
      <nav className="project-buttons" aria-label="Project sections">
        <Link className="text-link" href="#decisions">Open decisions</Link>
        <Link className="text-link" href={projectDecisionHistoryHref(project.id)}>Decision history</Link>
        <Link className="text-link" href="#costs-and-orders">Costs &amp; orders</Link>
      </nav>
    </div>
  </section>;
}

export function ProjectDecisionHistory({ project, viewer, outcomes, expanded }: {
  project: string; viewer: string; outcomes: ProjectOutcome[] | null; expanded: boolean;
}) {
  const recent = outcomes?.slice(0, decisionHistorySize);
  return <details className={`panel ${style.contextPanel} ${style.history}`} id="decision-history" open={expanded}>
    <summary>Decision history</summary>
    <div className="project-card-body">
      {recent === undefined ? <p role="status">Decision history could not be loaded.</p>
        : !recent.length ? <p className="muted">No decision outcomes have been recorded for this project.</p>
        : <>
          <p className="muted">Latest recorded outcomes from this project’s decision register.</p>
          <ol className="project-activity" aria-label="Recorded decision outcomes">
            {recent.map((record) => {
              const entry = decisionHistoryEntry(project, record, viewer);
              return <li key={record.id} className={style.outcome}>
                <div className="project-buttons"><strong>{record.title}</strong>
                  <span className="status" data-status={record.status === 'approved' ? 'done' : undefined}>{decisionOutcomes[record.status]}</span>
                </div>
                <small className="muted">{decisionKinds[record.kind]} · {entry.actor}</small>
                <p className="muted">
                  {entry.outcomeOn && <>Outcome date <time dateTime={entry.outcomeOn}>{showProjectDate(entry.outcomeOn)}</time></>}
                  {entry.outcomeOn && entry.recordedAt && ' · '}
                  {entry.recordedAt && <>Recorded <time dateTime={entry.recordedAt}>{localTime.format(new Date(entry.recordedAt))}</time></>}
                </p>
                {entry.evidence && <p className="prose">{entry.evidence}</p>}
                <Link className="text-link" href={entry.href} aria-label={`Open decision record: ${record.title}`}>Open decision record</Link>
              </li>;
            })}
          </ol>
          <Link className="text-link" href="#decisions">Full decision register</Link>
        </>}
    </div>
  </details>;
}

export function ProjectCostsAndOrders({ project, owner, expenses, orders }: {
  project: string; owner: boolean; expenses: ProjectExpenseRow[] | null; orders: ProjectOrderRow[] | null;
}) {
  const links = projectCostLinks(project, owner);
  return <section className={`panel ${style.contextPanel}`} id="costs-and-orders" aria-labelledby="project-cost-orders-title">
    <div className="panel-heading"><div><p className="eyebrow">Recent project records</p><h2 id="project-cost-orders-title">Costs &amp; orders</h2></div></div>
    <div className={`project-card-body ${style.costGrid}`}>
      <section id="procurement" aria-labelledby="project-orders-title">
        <h3 id="project-orders-title">Recorded orders</h3>
        {orders === null ? <p role="status">Order records could not be loaded.</p>
          : !orders.length ? <p className="muted">No current order records for this project.</p>
          : <ul className="project-activity">{orders.map((order) => <li key={order.id}>
            <strong>{order.title} <span className="status">{sourcingStatusLabel[order.status]}</span></strong>
            {order.supplier && <span>{order.supplier}</span>}
            {order.order_ref && <small>Reference: {order.order_ref}</small>}
            {order.delivery_confirmed_on ? <small>Confirmed delivery: {showProjectDate(order.delivery_confirmed_on)}</small>
              : order.expected_on ? <small>Expected delivery: {showProjectDate(order.expected_on)} (not confirmed)</small>
              : order.status === 'ordered' && <small>Delivery date not recorded.</small>}
          </li>)}</ul>}
        <Link className="text-link" href={links.orderHref}>Open project procurement</Link>
      </section>
      <section id="costs" aria-labelledby="project-expense-title">
        <h3 id="project-expense-title">{links.expenseTitle}</h3>
        {expenses === null ? <p role="status">Expense records could not be loaded.</p>
          : !expenses.length ? <p className="muted">{owner ? 'No current expense records for this project.'
            : 'You haven’t submitted any current expenses for this project.'}</p>
          : <ul className="project-activity">{expenses.map((expense) => <li key={expense.id}>
            <strong>{expense.supplier} · {formatExpensePounds(expense.amount_pence)}</strong>
            <small>{expenseStatuses[expense.status]} · <time dateTime={expense.document_date}>{showProjectDate(expense.document_date)}</time></small>
          </li>)}</ul>}
        <Link className="text-link" href={links.financeHref}>{links.financeLabel}</Link>
      </section>
    </div>
  </section>;
}
