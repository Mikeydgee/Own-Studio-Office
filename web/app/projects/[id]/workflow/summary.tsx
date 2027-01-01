import Link from 'next/link';
import { formatIncomePounds } from '../../../../lib/income';
import type { WorkflowProgress } from '../../../../lib/project-workflow';

export interface WorkflowSummaryBill {
  label: string;
  amount_pence: number;
  state: string;
  tone: string;
  reference: string | null;
  invoice_id: string | null;
}

export function ProjectWorkflowSummary({ projectId, label, progress, contract, bills }: {
  projectId: string;
  label: string;
  progress: WorkflowProgress;
  contract: { version: number; status: string } | null;
  bills: WorkflowSummaryBill[];
}) {
  return <section className="panel" id="project-workflow" aria-labelledby="workflow-summary-heading">
    <div className="panel-heading">
      <div><p className="eyebrow">Workflow and billing</p><h2 id="workflow-summary-heading">Stage progress</h2></div>
      <div className="project-buttons">
        <Link className="button secondary" href={`/projects/${projectId}/workflow`}>Workflow, contracts and billing</Link>
        <Link className="button secondary" href={`/projects/${projectId}/client-viewer`}>Client viewer</Link>
      </div>
    </div>
    {!progress.stage
      ? <p className="empty">This workflow has no stages yet. Open the workflow page to check the setup.</p>
      : <>
        <p><strong>{label}:</strong> {progress.stage.title} (stage {progress.position} of {progress.total})
          {progress.allComplete ? ' · all stages complete' : ''}.</p>
        {progress.remaining.length
          ? <><p className="muted">Left in this stage:</p><ul>{progress.remaining.map((entry) => <li key={entry.key}>{entry.title}</li>)}</ul></>
          : <p className="muted">All milestones for this stage are complete.</p>}
        {progress.nextStage
          ? <p><strong>Next stage:</strong> {progress.nextStage.title} — {progress.nextStage.summary}</p>
          : progress.allComplete && <p className="muted">Every stage in this workflow is complete.</p>}
      </>}
    <p><strong>Contract:</strong> {contract ? `v${contract.version} (${contract.status})` : 'No contract revision saved yet.'}</p>
    {bills.length > 0
      ? <ul className="enquiry-list">{bills.map((bill, index) => <li key={`${bill.label}-${bill.reference ?? index}`} className="enquiry-row">
        <div><strong>{bill.label}</strong><small>{formatIncomePounds(bill.amount_pence)}{bill.reference ? ` · ${bill.reference}` : ''}</small></div>
        <div><span className="status" data-status={bill.tone}>{bill.state}</span></div>
        {bill.invoice_id && <div><Link className="text-link" href={`/finance?project=${projectId}#income-${bill.invoice_id}`}>Open in Finance</Link></div>}
      </li>)}</ul>
      : <p className="muted">No stage bills or extra-payment requests yet.</p>}
  </section>;
}
