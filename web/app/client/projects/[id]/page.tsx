import Link from 'next/link';
import { clientPromiseLabels, type SharedPromise } from '../../../../lib/client-promises';
import { ClientHandoverPanel } from './handover';
import type { ClientHandoverBundle } from '../../../../lib/client-handover';
import { ClientReviews } from './reviews';
import { sendPrivateFeedback } from './actions';
import type { ClientReviewBundle } from '../../../../lib/client-review';
import { notFound } from 'next/navigation';
import {
  clientActor, confirmedMilestoneLabel, stableClientPath, type ClientContractBundle, type ClientInvoice,
  type ClientOutOfScopeContract, type ClientPaymentRequest, type ClientView, type ClientWorkflowTrack
} from '../../../../lib/client-viewer';
import { isUuid } from '../../../../lib/client-portal';
import { londonToday } from '../../../../lib/growth';
import { billingState } from '../../../../lib/project-workflow';
import { AuthShell } from '../../../auth-shell';
import { clientViewerSession } from '../access';
import { leaveClientViewer } from '../../sign-in/actions';

export const dynamic = 'force-dynamic';
const pounds = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });
const date = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
const displayDate = (value: string) => date.format(new Date(`${value}T12:00:00Z`));

const messages: Record<string,string> = {
  'review-recorded': 'Your decision is recorded. You can see its dated receipt below.',
  'review-changed': 'That revision is no longer open or could not be recorded. Review the latest details.',
  'change-invalid': 'Describe the change before saving your request.',
  'change-requested': 'The studio can now review your change request. It does not authorise work.',
  'feedback-invalid': 'Feedback could not be recorded. You can contact the studio directly.',
  'feedback-saved': 'Your feedback is recorded privately for the studio to review.',
  'handover-invalid': 'This handover is no longer open or you are not the named contact. Check the current details.',
  'handover-signed': 'You acknowledged this handover revision.'
};
const approvalLabels: Record<string, string> = {
  not_assessed: 'Not assessed yet', not_required: 'Not required', required: 'Required', submitted: 'Submitted', approved: 'Approved'
};
const stageStatusLabels: Record<string, string> = {
  complete: 'Complete', active: 'In progress', pending: 'Not started'
};

function ContractRevision({ revision }: { revision: ClientContractBundle['revisions'][number] }) {
  return <article>
    <h3>Version {revision.version} · {revision.title}</h3>
    <p className="muted">Saved {displayDate(revision.created_at.slice(0, 10))} · {revision.status === 'agreed' ? 'Agreed' : 'Draft'}</p>
    <p className="prose" style={{ whiteSpace: 'pre-wrap' }}>{revision.body}</p>
    {revision.fee_schedule.length > 0 && <>
      <h4>Fees and payment stages</h4>
      <ul>{revision.fee_schedule.map((fee) => <li key={fee.group_key}>{fee.label}: {pounds.format(fee.amount_pence / 100)} · due {fee.due_days} days after the invoice date</li>)}</ul>
    </>}
    <p><strong>Rooms in scope:</strong> {revision.scope_rooms.join(', ') || 'Not listed'} ·
      <strong> Deliverables:</strong> {revision.scope_deliverables.join(', ') || 'Not listed'} ·
      <strong> Not included:</strong> {revision.scope_exclusions.join(', ') || 'Not listed'} ·
      <strong> Revision rounds:</strong> {revision.revision_allowance}</p>
  </article>;
}

function StagePanel({ track, addon = false }: { track: ClientWorkflowTrack; addon?: boolean }) {
  const current = track.current_stage;
  const heading = addon ? `Add-on: ${track.label}` : 'Where your project is';
  return <section className="panel" aria-labelledby={addon ? 'client-addon-stage' : 'client-stage'}>
    <h2 id={addon ? 'client-addon-stage' : 'client-stage'}>{heading}</h2>
    {!current ? <p>The studio has not started this stage plan yet.</p> : <>
      <p><strong>Current stage {current.sequence + 1} of {track.stages.length}: {current.title}</strong></p>
      {current.summary && <p>{current.summary}</p>}
      <h3>Still to do in this stage</h3>
      {current.remaining.length > 0
        ? <ul>{current.remaining.map((label, index) => <li key={`${label}-${index}`}>{label}</li>)}</ul>
        : <p>All items for this stage are complete.</p>}
      <h3>Next stage</h3>
      {current.next_stage
        ? <p><strong>{current.next_stage.title}</strong>{current.next_stage.summary ? ` — ${current.next_stage.summary}` : ''}</p>
        : track.status === 'complete'
          ? <p>This was the last stage. The full stage plan is complete.</p>
          : <p>This is the last stage in this plan.</p>}
    </>}
    <details>
      <summary>All stages in this plan</summary>
      <ol className="enquiry-list">{track.stages.map((stage) => <li key={stage.key}>
        <strong>{stage.title}</strong> · <span className="status" data-status={stage.status === 'complete' ? 'done' : stage.status === 'active' ? 'review' : undefined}>{stageStatusLabels[stage.status] ?? stage.status}</span>
      </li>)}</ol>
    </details>
  </section>;
}

function ViewerUnavailable() {
  return <AuthShell layout="page">
    <p className="eyebrow">Own. Interior Design · Your project</p>
    <h1>This page is temporarily unavailable<span className="period" aria-hidden="true" /></h1>
    <p className="prose">We could not load your project just now. Your access is still valid. Try again in a moment, or email <a className="text-link" href="mailto:desk@ownsupport.co.uk">desk@ownsupport.co.uk</a> if it keeps happening.</p>
    <Link className="button secondary" href="?retry=1">Try again</Link>
  </AuthShell>;
}

export default async function ClientProject({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ status?: string }>;
}) {
  const { id } = await params;
  const { status } = await searchParams;
  if (!isUuid(id)) notFound();
  const db = await clientViewerSession(stableClientPath(id));
  // Advance stages and stage bills when earlier client actions completed a prerequisite.
  await db.rpc('studio_project_workflow_sync', { p_project: id });
  const result = await db.rpc('studio_client_viewer', { p_project: id });
  if (result.error) return <ViewerUnavailable />;
  if (!result.data) notFound();
  const viewer = result.data as ClientView;
  // Separate fail-closed DTOs with the same named access check. Do not impersonate
  // a studio owner or fall back to selecting private finance tables.
  const [invoiceResult, reviewResult, handoverResult, promiseResult, contractResult, paymentResult, outOfScopeResult] = await Promise.all([
    db.rpc('studio_client_invoice_summary', { p_project: id }),
    db.rpc('studio_client_review_bundle', { p_project: id, p_owner: false }),
    db.rpc('studio_client_handover_bundle', { p_project: id, p_owner: false }),
    db.rpc('studio_client_viewer_promises', { p_project: id }),
    db.rpc('studio_client_contract_bundle', { p_project: id }),
    db.rpc('studio_client_payment_requests', { p_project: id }),
    db.rpc('studio_client_out_of_scope_contracts', { p_project: id })
  ]);
  const reviews = reviewResult.error ? null : reviewResult.data as ClientReviewBundle | null;
  const invoices = (invoiceResult.data ?? []) as ClientInvoice[];
  const promises = (promiseResult.data ?? []) as SharedPromise[];
  const contractBundle = contractResult.error ? null : contractResult.data as ClientContractBundle | null;
  const latestContract = contractBundle?.revisions?.[0] ?? null;
  const paymentRequests = paymentResult.error ? null : (paymentResult.data ?? []) as ClientPaymentRequest[];
  const outOfScopeContracts = outOfScopeResult.error ? null : (outOfScopeResult.data ?? []) as ClientOutOfScopeContract[];
  const site = viewer.site;
  const workflow = viewer.workflow;
  const today = londonToday();

  return <AuthShell layout="page">
    <Link className="text-link" href="/client/projects">Your projects</Link>
    <p className="eyebrow">Own. Interior Design</p>
    <h1>{viewer.title}</h1>
    {status && messages[status] && <p className="notice" role="status">{messages[status]}</p>}
    {viewer.summary && <p>{viewer.summary}</p>}
    {workflow?.primary && <StagePanel track={workflow.primary} />}
    {workflow?.addon && <StagePanel track={workflow.addon} addon />}
    {(viewer.brief_summary || site) && <section className="panel" aria-labelledby="client-brief">
      <h2 id="client-brief">Your brief</h2>
      {viewer.brief_summary && <p className="prose" style={{ whiteSpace: 'pre-wrap' }}>{viewer.brief_summary}</p>}
      {site && <>
        {site.floor_area_sqm != null && <p><strong>Floor area:</strong> {site.floor_area_sqm} m²</p>}
        {site.special_considerations?.length > 0 && <><h3>Special considerations</h3>
          <ul>{site.special_considerations.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}</ul></>}
        <p><strong>Planning:</strong> {approvalLabels[site.planning_status] ?? site.planning_status} ·
          <strong> Building regulations:</strong> {approvalLabels[site.building_regs_status] ?? site.building_regs_status}</p>
      </>}
    </section>}
    <section className="panel" aria-labelledby="client-next-step"><h2 id="client-next-step">Next step</h2>
      {viewer.next_step ? <p>{clientActor(viewer.next_actor)}: {viewer.next_step}</p> : <p>The studio hasn’t shared a next step yet.</p>}
    </section>
    <section className="panel" aria-labelledby="client-milestones"><h2 id="client-milestones">Milestones</h2>
      {viewer.milestones.length ? <ul className="enquiry-list">
        {viewer.milestones.map((item) => <li key={item.id}>
          <strong>{item.title}</strong>
          <div>{confirmedMilestoneLabel(item.certainty)}: {displayDate(item.start_on)}
            {item.end_on && ` to ${displayDate(item.end_on)}`} · {clientActor(item.owner_side)}</div>
          {item.client_note && <p>{item.client_note}</p>}
        </li>)}
      </ul> : <p>The studio hasn’t shared any milestone dates yet.</p>}
    </section>
    {contractResult.error
      ? <section className="panel"><h2>Your contract</h2><p role="status">Contract information is temporarily unavailable.</p></section>
      : <section className="panel" aria-labelledby="client-contract"><h2 id="client-contract">Your contract</h2>
        {latestContract ? <>
          <p className="muted">Latest revision: version {latestContract.version} of {contractBundle?.revisions.length ?? 1}. Every revision is listed here, newest first.</p>
          <ContractRevision revision={latestContract} />
          {contractBundle && contractBundle.revisions.length > 1 && <details>
            <summary>Earlier versions ({contractBundle.revisions.length - 1})</summary>
            {contractBundle.revisions.slice(1).map((revision) => <details key={revision.id}>
              <summary>Version {revision.version} · {revision.title} · {revision.status}</summary>
              <ContractRevision revision={revision} />
            </details>)}
          </details>}
        </> : <p>The studio has not shared a contract yet.</p>}
      </section>}
    {outOfScopeResult.error
      ? <section className="panel"><h2>Additional works agreements</h2><p role="status">Additional works agreements are temporarily unavailable.</p></section>
      : outOfScopeContracts && outOfScopeContracts.length > 0 && <section className="panel" id="client-out-of-scope" aria-labelledby="client-out-of-scope-heading">
        <h2 id="client-out-of-scope-heading">Additional works agreements</h2>
        <p>These separate agreements cover work requested outside your main agreed scope. Each one explains why it was outside scope, what it covers and the additional fee.</p>
        {outOfScopeContracts.map((contract) => <details key={contract.id} open={outOfScopeContracts.length === 1}>
          <summary><strong>{contract.contract_title}</strong>{contract.fee_pence != null ? ` · ${pounds.format(contract.fee_pence / 100)}` : ''}{contract.invoice_reference ? ` · invoice ${contract.invoice_reference}` : ''}</summary>
          <p className="prose" style={{ whiteSpace: 'pre-wrap' }}>{contract.contract_body}</p>
          {contract.covers.length > 0 && <><h3>What it covers</h3><ul>{contract.covers.map((entry, index) => <li key={`${entry}-${index}`}>{entry}</li>)}</ul></>}
          {contract.exclusions.length > 0 && <><h3>Not included</h3><ul>{contract.exclusions.map((entry, index) => <li key={`${entry}-${index}`}>{entry}</li>)}</ul></>}
          {contract.invoice_reference && <p><a className="text-link" href="#client-invoices">See invoice {contract.invoice_reference} in your invoices</a>{contract.invoice_due_on ? ` · due ${displayDate(contract.invoice_due_on)}` : ''}</p>}
          <p className="muted">Approved {contract.approved_at ? displayDate(contract.approved_at.slice(0, 10)) : ''}. Reply to the studio email to accept this agreement in writing.</p>
        </details>)}
      </section>}
    {promiseResult.error ? <p role="status">Shared promises are temporarily unavailable.</p> :
      promises.length > 0 && <section className="panel" aria-labelledby="client-promises">
        <h2 id="client-promises">Studio commitments</h2>
        <ul className="enquiry-list">{promises.map((promise, index) => <li key={index}>
          <strong>{promise.title}</strong>
          <p>{promise.next_step}</p><small>{clientPromiseLabels[promise.state]} · Due {displayDate(promise.due_on)}</small>
        </li>)}</ul>
      </section>}
    <ClientReviews project={id} bundle={reviews} />
    <section className="panel" aria-labelledby="client-invoices"><h2 id="client-invoices">Invoices</h2>
      {invoiceResult.error ? <p role="status">Invoice information is temporarily unavailable.</p>
        : invoices.length ? <ul className="enquiry-list">{invoices.map((invoice) => {
          const state = billingState({
            status: invoice.status, amount_pence: invoice.total_pence, paid_pence: invoice.settled_pence, due_on: invoice.due_on
          }, today);
          return <li key={invoice.invoice_id}>
            <div className="enquiry-row">
              <div><strong>{invoice.reference ?? 'Invoice'}</strong> · Issued {displayDate(invoice.issued_on)}
                {invoice.due_on && <> · due {displayDate(invoice.due_on)}</>}</div>
              <span className="status" data-status={state.tone}>{state.label}</span>
            </div>
            <div>{pounds.format(invoice.total_pence / 100)} total · {pounds.format(invoice.settled_pence / 100)} settled · {pounds.format(invoice.outstanding_pence / 100)} outstanding</div>
          </li>;
        })}</ul> : <p>No invoices are shared for this project.</p>}
    </section>
    {paymentResult.error
      ? <section className="panel"><h2>Additional payment requests</h2><p role="status">Payment requests are temporarily unavailable.</p></section>
      : paymentRequests && paymentRequests.length > 0 && <section className="panel" aria-labelledby="client-payment-requests">
        <h2 id="client-payment-requests">Additional payment requests</h2>
        <p>These requests are for tasks outside your agreed scope. The studio has given a reason for each one.</p>
        <ul className="enquiry-list">{paymentRequests.map((request) => <li key={request.id}>
          <strong>{request.amount_pence != null ? pounds.format(request.amount_pence / 100) : 'Amount to be confirmed'}</strong>
          {' '}· {request.status === 'payment_requested' ? 'Payment requested' : request.status === 'amount_required' ? 'Fee being confirmed' : 'Under review'}
          <div>Request: {request.request_text}</div>
          <div>Reason: {request.reason}</div>
          <small>Raised {displayDate(request.created_at.slice(0, 10))}</small>
        </li>)}</ul>
      </section>}
    <ClientHandoverPanel project={id} bundle={handoverResult.error ? null : handoverResult.data as ClientHandoverBundle | null} />
    <section className="panel" id="client-feedback" aria-labelledby="client-feedback-heading">
      <h2 id="client-feedback-heading">Share something privately</h2>
      <p>Your feedback is visible to the studio only, not to other project members.</p>
      <form className="stack" action={sendPrivateFeedback}>
        <input type="hidden" name="project" value={id} />
        <label>What should we know? <textarea name="note" rows={3} required maxLength={1200} /></label>
        <button className="button secondary">Send private feedback to the studio</button>
      </form>
    </section>
    <form action={leaveClientViewer}><button className="button secondary">Sign out</button></form>
  </AuthShell>;
}
