import Link from 'next/link';
import { forecastMargin, pctLabel } from '../../lib/rollout/f15-margin';
import { forecastCash, type CashScenario } from '../../lib/rollout/f21-cash';
import { reviewDebt } from '../../lib/rollout/f22-collections';
import { reconcileMonth } from '../../lib/rollout/f24-reconciliation';
import { formatPence } from '../../lib/rollout/shared';
import {
  addCashSchedule, createCollectionCase, rebuildCashForecast, rebuildMarginSnapshot,
  recordCollectionAction, resolveFinanceException, runReconciliation, saveCashAnchor
} from './rollout-actions';

const notices: Record<string, string> = {
  'margin-saved': 'Margin snapshot rebuilt and saved.',
  'anchor-saved': 'Cash anchor saved.',
  'schedule-saved': 'Cash schedule item saved.',
  'forecast-saved': 'Cash forecast rebuilt and saved.',
  'case-saved': 'Collection case opened.',
  'step-saved': 'Collection step recorded.',
  replayed: 'That collection step was already recorded.',
  reconciled: 'Reconciliation run saved.',
  'exception-saved': 'Exception updated.',
  'anchor-needed': 'Record a cash anchor before rebuilding the forecast.',
  invalid: 'Check the values and try again.',
  denied: 'Only the owner can use this finance view.',
  failed: 'The change could not be saved. Try again.'
};

function Notice({ notice }: { notice?: string }) {
  if (!notice || !notices[notice]) return null;
  return <p className="notice" role={notice === 'invalid' || notice === 'denied' || notice === 'failed' ? 'alert' : 'status'}>{notices[notice]}</p>;
}

function FinanceTabs({ active }: { active: string }) {
  const tabs = [
    ['margin', 'Margin'], ['forecast', '13-week cash'], ['collections', 'Collections'], ['close', 'Month-end close']
  ];
  return <nav className="project-buttons" aria-label="Finance rollout views">
    {tabs.map(([key, label]) => <Link key={key} className="text-link" href={`/finance?view=${key}`}
      aria-current={active === key ? 'page' : undefined}>{label}</Link>)}
  </nav>;
}

export function MarginView({ projects, snapshots, selectedProject, result, feeVat = null, variationCount = 0, today, notice, unavailable = false, incomplete = false }: {
  projects: { id: string; title: string }[];
  snapshots: any[];
  selectedProject?: string;
  result: ReturnType<typeof forecastMargin> | null;
  feeVat?: { grossPence: number; vatPence: number; netPence: number; bases: string[] } | null;
  variationCount?: number;
  today: string;
  notice?: string;
  unavailable?: boolean;
  incomplete?: boolean;
}) {
  return <>
    <header className="page-heading">
      <div><p className="eyebrow">Finance · F15</p><h1>Forecast project profitability<span className="period" aria-hidden="true" /></h1>
        <p>Owner-only contribution and margin, with missing inputs shown as unknown rather than green.</p></div>
    </header>
    <FinanceTabs active="margin" />
    <Notice notice={notice} />
    {unavailable && <p className="notice" role="alert">Margin inputs could not be loaded. Refresh to try again.</p>}
    {!unavailable && incomplete && <p className="notice" role="status">Some margin inputs may be missing because a record limit was reached.</p>}
    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">Worked example</p><h2>£5,000 less £1,800, £1,200 and £450</h2></div></div>
      <p>Revenue £5,000 − confirmed labour £1,800 − remaining effort £1,200 − direct costs £450 = <strong>£1,550</strong> contribution, <strong>31%</strong> margin. An invoice of £300 against a £450 commitment keeps total exposure at £450.</p>
    </section>
    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">Projects</p><h2>Select a project</h2></div></div>
      <div className="project-buttons">
        {projects.map((project) => <Link key={project.id} className="text-link"
          href={`/finance?view=margin&project=${project.id}`}>{project.title}</Link>)}
        {!projects.length && !unavailable && <p className="muted">No projects are available.</p>}
      </div>
    </section>
    {selectedProject && result && !unavailable && <section className="panel">
      <div className="panel-heading">
        <div><p className="eyebrow">Forecast</p><h2>{projects.find((row) => row.id === selectedProject)?.title ?? 'Project'}</h2></div>
        <span className="status" data-status={result.state === 'ok' ? 'done' : result.state === 'alert' ? 'failed' : 'review'}>{result.state}</span>
      </div>
      {result.ok ? <>
        <dl className="growth-figures">
          <div className="growth-figure"><dt>Revenue</dt><dd>{formatPence(result.revenuePence)}</dd></div>
          <div className="growth-figure"><dt>Contribution</dt><dd>{formatPence(result.contributionPence)}</dd></div>
          <div className="growth-figure"><dt>Margin</dt><dd>{pctLabel(result.marginBps)}</dd></div>
          <div className="growth-figure"><dt>Downside</dt><dd>{pctLabel(result.downside?.marginBps ?? null)}</dd></div>
        </dl>
        <p className="muted">Confirmed labour {formatPence(result.labourPence)} · remaining effort {formatPence(result.remainingPence)} · direct costs {formatPence(result.otherPence)}</p>
        {feeVat && (feeVat.grossPence > 0 || feeVat.netPence > 0) && <p className="muted">
          Accepted fees are net of VAT: {formatPence(feeVat.grossPence)} gross − {formatPence(feeVat.vatPence)} VAT = {formatPence(feeVat.netPence)} net.
          {' '}Basis: {feeVat.bases.includes('line_trace')
            ? 'recorded proposal line amounts (20% VAT removed from invoice totals)'
            : '20% VAT removed from the recorded gross total'}.
        </p>}
        {variationCount > 0 && <p className="muted">Confirmed variation impacts included: {variationCount}.</p>}
        {result.missingRefs.length > 0 && <p className="notice" role="alert">Missing inputs: {result.missingRefs.join(', ')}. This is unknown, not a green margin.</p>}
        {result.alert?.active && <p className="notice" role="alert">Margin alert: {result.alert.reason}. Drivers: {(result.alert.costDrivers ?? []).join(', ') || 'see snapshot'}.</p>}
        {result.drivers?.length > 0 && <ul>{result.drivers.map((driver) => <li key={driver.key}>{driver.label}: {formatPence(driver.amountPence)}</li>)}</ul>}
      </> : <p className="notice" role="alert">Margin could not be calculated: {result.code ?? 'invalid input'}.</p>}
      <form className="stack" action={rebuildMarginSnapshot}>
        <input type="hidden" name="project" value={selectedProject} />
        <button className="button">Rebuild and save snapshot</button>
      </form>
    </section>}
    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">Saved snapshots</p><h2>Margin history</h2></div></div>
      {snapshots.length ? <ul>{snapshots.map((row) => <li key={row.id}>
        <strong>{projects.find((project) => project.id === row.project_id)?.title ?? row.project_id}</strong>
        {' · '}{row.as_of?.slice(0, 10)} · {row.state} · contribution {formatPence(row.contribution_pence)} · margin {pctLabel(row.margin_bps)}
        {row.missing_refs?.length ? ` · missing ${row.missing_refs.join(', ')}` : ''}
      </li>)}</ul> : <p className="muted">{unavailable ? 'Saved snapshots could not be loaded.' : 'No margin snapshots saved yet.'}</p>}
    </section>
  </>;
}

export function ForecastView({ anchors, schedules, runs, forecasts, today, notice, unavailable = false, incomplete = false }: {
  anchors: any[];
  schedules: any[];
  runs: any[];
  forecasts: Record<CashScenario, ReturnType<typeof forecastCash>> | null;
  today: string;
  notice?: string;
  unavailable?: boolean;
  incomplete?: boolean;
}) {
  const scenarios: Array<[CashScenario, string]> = [['base', 'Base'], ['delayed_receipt', 'Delayed receipts (+14 days)'], ['pipeline', 'Pipeline']];
  return <>
    <header className="page-heading">
      <div><p className="eyebrow">Finance · F21</p><h1>Thirteen-week cash forecast<span className="period" aria-hidden="true" /></h1>
        <p>Monday-based London weeks from the reconciled anchor. Undated and overdue items stay in a separate action list.</p></div>
    </header>
    <FinanceTabs active="forecast" />
    <Notice notice={notice} />
    {unavailable && <p className="notice" role="alert">Cash inputs could not be loaded. Refresh to try again.</p>}
    {!unavailable && incomplete && <p className="notice" role="status">Some cash inputs may be missing because a record limit was reached.</p>}
    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">Anchor</p><h2>Reconciled opening cash</h2></div></div>
      <form className="stack" action={saveCashAnchor}>
        <div className="form-grid">
          <label>As of<input name="as_of" type="date" required defaultValue={today} /></label>
          <label>Opening balance (£)<input name="balance" inputMode="decimal" required placeholder="10000.00" /></label>
          <label>Reserve (£)<input name="reserve" inputMode="decimal" required placeholder="2500.00" /></label>
        </div>
        <button className="button">Save anchor</button>
      </form>
      {anchors.length > 0 && <p className="muted">Latest anchor: {anchors[0].as_of} · {formatPence(anchors[0].balance_pence)} · reserve {formatPence(anchors[0].reserve_pence)}</p>}
    </section>
    {forecasts && !unavailable && scenarios.map(([key, label]) => {
      const forecast = forecasts[key];
      return <section className="panel" key={key}>
        <div className="panel-heading">
          <div><p className="eyebrow">{label}</p><h2>{forecast.state === 'complete' ? `Closing cash ${formatPence(forecast.closingPence)}` : 'Forecast unavailable'}</h2></div>
          <span className="status" data-status={forecast.state === 'complete' ? 'done' : 'review'}>{forecast.state}</span>
        </div>
        {forecast.state !== 'complete' && <p className="notice" role="alert">Forecast is {forecast.state}: {forecast.reason ?? 'ledger unavailable'}.</p>}
        {forecast.weeks.length > 0 && <div style={{ overflowX: 'auto' }}><table>
          <thead><tr><th>Week</th><th>From</th><th>Opening</th><th>Receipts</th><th>Payments</th><th>Closing</th><th>Reserve</th></tr></thead>
          <tbody>{forecast.weeks.map((week) => <tr key={week.index}>
            <td>{week.index + 1}</td><td>{week.from}</td><td>{formatPence(week.openingPence)}</td>
            <td>{formatPence(week.receiptsPence)}</td><td>{formatPence(week.paymentsPence)}</td>
            <td>{formatPence(week.closingPence)}</td><td>{week.reserveBreach ? 'Breach' : 'OK'}</td>
          </tr>)}</tbody>
        </table></div>}
        {forecast.alerts.length > 0 && <p className="notice" role="alert">{forecast.alerts.map((alert) => alert.message).join(' ')}</p>}
        {forecast.actionList.length > 0 && <details><summary>Action list ({forecast.actionList.length})</summary>
          <ul>{forecast.actionList.map((item) => <li key={`${item.sourceKey}:${item.reason}`}>{item.description} · {item.reason} · {item.dueOn ?? 'no date'} · {formatPence(item.amountPence)}</li>)}</ul>
        </details>}
      </section>;
    })}
    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">Schedule</p><h2>Owner-entered cash items</h2></div></div>
      <form className="stack" action={addCashSchedule}>
        <div className="form-grid">
          <label>Source key<input name="source_key" required maxLength={160} placeholder="tax:2027-01" /></label>
          <label>Due on<input name="due_on" type="date" required defaultValue={today} /></label>
          <label>Direction<select name="direction" defaultValue="out"><option value="out">Out</option><option value="in">In</option></select></label>
          <label>Amount (£)<input name="amount" inputMode="decimal" required placeholder="3500.00" /></label>
          <label>Scenario<select name="scenario" defaultValue="base"><option value="base">Base</option><option value="delayed_receipt">Delayed receipts</option><option value="pipeline">Pipeline</option></select></label>
          <label>Description<input name="description" maxLength={200} /></label>
        </div>
        <button className="button secondary">Add schedule item</button>
      </form>
      {schedules.length > 0 && <ul>{schedules.slice(0, 20).map((row) => <li key={row.id}>{row.due_on ?? 'No date'} · {row.direction} · {formatPence(row.remaining_pence)} · {row.scenario} · {row.description ?? row.source_key}</li>)}</ul>}
    </section>
    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">Rebuild</p><h2>Save a forecast run</h2></div></div>
      <form className="project-buttons" action={rebuildCashForecast}>
        <select name="scenario" defaultValue="base"><option value="base">Base</option><option value="delayed_receipt">Delayed receipts</option><option value="pipeline">Pipeline</option></select>
        <button className="button">Rebuild forecast</button>
      </form>
      {runs.length > 0 && <ul>{runs.slice(0, 10).map((run) => <li key={run.id}>{run.as_of} · {run.state} · {run.inputs_hash?.slice(0, 12)}</li>)}</ul>}
    </section>
  </>;
}

export function CollectionsView({ cases, invoices, today, notice, unavailable = false }: {
  cases: Array<{ collectionCase: any; invoice: any; steps: any[]; review: ReturnType<typeof reviewDebt> | null }>;
  invoices: any[];
  today: string;
  notice?: string;
  unavailable?: boolean;
  incomplete?: boolean;
}) {
  const openInvoiceIds = new Set(cases.map((row) => row.collectionCase.invoice_id));
  const available = invoices.filter((invoice) => !invoice.voided_at && !openInvoiceIds.has(invoice.id));
  return <>
    <header className="page-heading">
      <div><p className="eyebrow">Finance · F22</p><h1>Payment follow-up and disputes<span className="period" aria-hidden="true" /></h1>
        <p>Owner-only collection checkpoints. Suppressed cases stay visible and never send a backlogged burst.</p></div>
    </header>
    <FinanceTabs active="collections" />
    <Notice notice={notice} />
    {unavailable && <p className="notice" role="alert">Collections data could not be loaded. Refresh to try again.</p>}
    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">Open a case</p><h2>Choose an invoice</h2></div></div>
      <form className="project-buttons" action={createCollectionCase}>
        <select name="invoice" defaultValue={available[0]?.id ?? ''} required>
          {available.map((invoice) => <option key={invoice.id} value={invoice.id}>{invoice.reference ?? invoice.id} · {invoice.customer ?? 'Customer'} · {formatPence(invoice.amount_pence)}</option>)}
        </select>
        <button className="button" disabled={!available.length}>Open collection case</button>
      </form>
    </section>
    {cases.length === 0 && <section className="panel"><p className="muted">{unavailable ? 'Collection cases could not be loaded.' : 'No collection cases yet.'}</p></section>}
    {cases.map(({ collectionCase, invoice, steps, review }) => <section className="panel" key={collectionCase.id}>
      <div className="panel-heading">
        <div><p className="eyebrow">{invoice?.reference ?? collectionCase.invoice_id}</p><h2>{invoice?.customer ?? 'Invoice'} · {formatPence(review?.outstandingPence ?? invoice?.amount_pence ?? 0)}</h2></div>
        <span className="status" data-status={review?.action === 'send' ? 'review' : review?.action === 'complete' ? 'done' : undefined}>{review?.action ?? collectionCase.status}</span>
      </div>
      <p className="muted">Case status {collectionCase.status} · balance version {collectionCase.balance_version} · due {invoice?.due_on ?? '—'} · next {review?.nextDate ?? '—'}</p>
      {review?.reason && <p className="notice notice--quiet" role="status">Review: {review.reason}{review.ownerIntervention ? ' · owner intervention required' : ''}</p>}
      {review?.draft && <details><summary>Draft reminder ({review.draft.checkpoint} days)</summary>
        <p><strong>{review.draft.subject}</strong></p><pre style={{ whiteSpace: 'pre-wrap' }}>{review.draft.body}</pre>
        <p className="muted">No new bank details and no penalty. Recipient: {review.draft.recipient}</p>
      </details>}
      {steps.length > 0 && <ul>{steps.map((step) => <li key={step.id}>{step.checkpoint} days · {step.outcome} · {step.sentAt ?? 'not sent'} · {step.recipient ?? 'no recipient'}</li>)}</ul>}
      {review?.action === 'send' && review.checkpoint !== null && <form className="stack" action={recordCollectionAction}>
        <input type="hidden" name="case" value={collectionCase.id} />
        <input type="hidden" name="checkpoint" value={review.checkpoint} />
        <input type="hidden" name="balance_version" value={collectionCase.balance_version} />
        <input type="hidden" name="recipient" value={review.draft?.recipient ?? ''} />
        <input type="hidden" name="draft_ref" value={review.draft?.subject ?? ''} />
        <div className="project-buttons">
          <button className="button" name="outcome" value="queued">Queue draft</button>
          <button className="button secondary" name="outcome" value="sent">Record sent</button>
          <button className="button secondary" name="outcome" value="suppressed">Suppress</button>
        </div>
      </form>}
    </section>)}
  </>;
}

export function CloseView({ period, cutoff, result, runs, exceptions, notice, unavailable = false, incomplete = false }: {
  period: string;
  cutoff: string;
  result: ReturnType<typeof reconcileMonth> | null;
  runs: any[];
  exceptions: any[];
  notice?: string;
  unavailable?: boolean;
  incomplete?: boolean;
}) {
  return <>
    <header className="page-heading">
      <div><p className="eyebrow">Finance · F24</p><h1>Reconciliation and month-end exceptions<span className="period" aria-hidden="true" /></h1>
        <p>Owner-only read-only checks. No posting, write-off or destructive ledger adjustment.</p></div>
    </header>
    <FinanceTabs active="close" />
    <Notice notice={notice} />
    {unavailable && <p className="notice" role="alert">Close records could not be fully loaded. Refresh to try again.</p>}
    {!unavailable && incomplete && <p className="notice" role="status">Some close records may be missing because a record limit was reached.</p>}
    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">Run</p><h2>Month-end close</h2></div></div>
      <form className="project-buttons" action={runReconciliation}>
        <label>Period<input name="period" type="month" defaultValue={period} required /></label>
        <label>Cutoff<input name="cutoff" type="date" defaultValue={cutoff} required /></label>
        <button className="button">Run reconciliation</button>
      </form>
      <p><Link className="text-link" href={`/finance/rollout-export?period=${period}&cutoff=${cutoff}`}>Download owner-only CSV</Link></p>
    </section>
    {result && <section className="panel">
      <div className="panel-heading">
        <div><p className="eyebrow">{result.period ?? period}</p><h2>Reconciliation result</h2></div>
        <span className="status" data-status={result.state === 'complete' ? 'done' : 'review'}>{result.state}</span>
      </div>
      {result.ok && result.totals ? <>
        <dl className="growth-figures">
          <div className="growth-figure"><dt>Invoiced</dt><dd>{formatPence(result.totals.invoicedPence)}</dd></div>
          <div className="growth-figure"><dt>Paid</dt><dd>{formatPence(result.totals.paidPence)}</dd></div>
          <div className="growth-figure"><dt>Expenses</dt><dd>{formatPence(result.totals.expensePence)}</dd></div>
          <div className="growth-figure"><dt>Open exceptions</dt><dd>{result.totals.openExceptions}</dd></div>
        </dl>
        <p className="muted">Export status: {result.exportStatus}. {result.incomplete ? 'Evidence is incomplete; the export is provisional.' : 'Evidence is complete.'}</p>
        {result.exceptions.length > 0 && <div style={{ overflowX: 'auto' }}><table>
          <thead><tr><th>Rule</th><th>State</th><th>Variance</th><th>Summary</th><th>Sources</th></tr></thead>
          <tbody>{result.exceptions.map((exception) => <tr key={exception.id}>
            <td>{exception.rule}</td><td>{exception.state}</td><td>{formatPence(exception.variancePence)}</td>
            <td>{exception.summary}</td><td>{exception.sourceRefs.join(', ')}</td>
          </tr>)}</tbody>
        </table></div>}
      </> : <p className="notice" role="alert">Reconciliation could not run: {result.error ?? 'invalid input'}.</p>}
    </section>}
    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">Saved runs</p><h2>Recent reconciliations</h2></div></div>
      {runs.length ? <ul>{runs.map((run) => <li key={run.id}>{run.period} · {run.as_of} · {run.state} · {run.source_hash?.slice(0, 12)}</li>)}</ul> : <p className="muted">{unavailable ? 'Saved runs could not be loaded.' : 'No reconciliation runs saved yet.'}</p>}
    </section>
    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">Exceptions</p><h2>Review and defer</h2></div></div>
      {exceptions.length ? <ul>{exceptions.map((row) => <li key={row.id}>
        <strong>{row.rule}</strong> · {row.state} · variance {formatPence(row.variance_pence)} · {row.resolution_note ?? 'no note'}
        <form className="project-buttons" action={resolveFinanceException}>
          <input type="hidden" name="exception" value={row.id} />
          <select name="state" defaultValue={row.state}><option value="open">Open</option><option value="deferred">Deferred</option><option value="resolved">Resolved</option><option value="dismissed">Dismissed</option></select>
          <input name="note" placeholder="Resolution note" defaultValue={row.resolution_note ?? ''} />
          <input name="expires_at" type="date" defaultValue={row.expires_at ?? ''} />
          <button className="button secondary">Save</button>
        </form>
      </li>)}</ul> : <p className="muted">{unavailable ? 'Saved exceptions could not be loaded.' : 'No saved exceptions yet.'}</p>}
    </section>
  </>;
}
