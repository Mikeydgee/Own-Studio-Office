import { randomUUID } from 'node:crypto';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireMember } from '../../../lib/access';
import { modelConfigured } from '../../../lib/config';
import { getEnquiries } from '../../../lib/enquiries';
import type { Project, ProjectActivity, ProjectReview } from '../../../lib/project';
import type { DrawingReference, ProjectDecision } from '../../../lib/project-decisions';
import { isEnquiryId } from '../../../lib/studio';
import { Shell } from '../../shell';
import { ProjectOverview } from '../views';
import { ClientPortalPanel, type PortalDecisionRow, type PortalUpdateRow } from '../portal-forms';
import type { PortalProject } from '../../../lib/client-portal';
import { DrawingIssues, drawingPageSize } from '../drawing-issues';
import { DecisionRegister, decisionPageSize } from '../decision-register';
import { IssuedDocuments, type IssuedDelivery, type IssuedRow } from '../issued-documents';
import { ProjectCostsAndOrders, ProjectDecisionHistory, ProjectStatusOverview, decisionHistorySize, projectCostListSize,
  type ProjectExpenseRow, type ProjectOrderRow } from '../project-context';
import type { ProjectBlocker, ProjectOutcome } from '../project-context-data';
import { featureVisible } from '../../../lib/rollout/flags';
import { londonToday } from '../../../lib/growth';
import { billingState, workflowProgress, type CompletionCode, type WorkflowKey, type WorkflowTrackView } from '../../../lib/project-workflow';
import { ensureProjectWorkflow, syncProjectWorkflow } from '../../../lib/project-workflow-server';
import { ProjectWorkflowSummary, type WorkflowSummaryBill } from './workflow/summary';
import { assessScopeChange, confirmScopeSignal, lockScopeBaseline } from './scope-actions';

export const dynamic = 'force-dynamic';

const scopeNotices: Record<string, string> = {
  'baseline-saved': 'Scope baseline locked.',
  'baseline-conflict': 'That baseline version already exists.',
  'baseline-required': 'Lock an accepted scope baseline before assessing a change.',
  'scope-assessed': 'Change request assessed against the locked baseline.',
  'scope-confirmed': 'Scope classification and hold confirmed by John.',
  disabled: 'F14 is not enabled for this user.',
  denied: 'Only John can lock a baseline or confirm a hold.',
  invalid: 'Check the scope request fields.',
  failed: 'The scope record could not be saved.'
};

const scopeAlertNotices = new Set(['baseline-conflict', 'baseline-required', 'disabled', 'denied', 'invalid', 'failed']);

const decisionDetails = `id,title,detail,kind,needed_by,blocks_work,cost_impact_pence,programme_days,status,
  outcome_evidence,outcome_on,version,drawing:studio_drawing_issues!studio_decision_project_drawing(id,drawing_ref,revision,voided_at)`;

export default async function ProjectDetail({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ notice?: string; drawing?: string; issues?: string;
    decisions?: string; decisionNotice?: string; decisionDrawing?: string; portal?: string;
    focusDecision?: string; decisionHistory?: string }>
}) {
  const { db, owner, uid, aal } = await requireMember();
  const [{ id }, { notice, drawing, issues, decisions, decisionNotice, decisionDrawing, portal, focusDecision, decisionHistory }] =
    await Promise.all([params, searchParams]);
  if (!isEnquiryId(id)) notFound();
  const drawingPage = issues && /^\d{1,6}$/.test(issues) ? Number(issues) : 0;
  const firstIssue = drawingPage * drawingPageSize;
  const decisionPage = decisions && /^\d{1,6}$/.test(decisions) ? Number(decisions) : 0;
  const firstDecision = decisionPage * decisionPageSize;
  const activeDrawings = () => db.from('studio_drawing_issues').select('id,drawing_ref,revision,voided_at')
    .eq('project_id', id).is('voided_at', null);
  const expenses = db.from('studio_expenses').select('id,supplier,document_date,amount_pence,status')
    .eq('project_id', id).is('voided_at', null)
    .order('document_date', { ascending: false }).order('id').limit(projectCostListSize);
  const [project, activity, review, clientLink, drawingIssues, decisionRows, drawingOptions, selectedDrawing,
    portalUpdates, portalDecisions, enquiries, issuedDocuments, blockers, outcomes, focus, expenseRows, orderRows] = await Promise.all([
    db.from('studio_projects').select('*').eq('id', id).maybeSingle(),
    db.from('studio_project_activity').select('id,actor,text,created_at')
      .eq('project_id', id).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(8),
    db.from('studio_tasks').select('id,status,project_proposal,project_version')
      .eq('project_id', id).in('status', ['queued', 'running', 'review', 'failed'])
      .order('created_at', { ascending: false }).limit(1).maybeSingle(),
    owner ? db.from('studio_client_links').select('next_step').eq('project_id', id).maybeSingle() : null,
    db.from('studio_drawing_issues').select('id,drawing_ref,revision,issued_on,email_subject,voided_at,issue_purpose,survey_room').eq('project_id', id)
      .order('issued_on', { ascending: false }).order('recorded_at', { ascending: false }).order('id', { ascending: false })
      .range(firstIssue, firstIssue + drawingPageSize),
    db.from('studio_project_decisions').select(decisionDetails)
      .eq('project_id', id).order('resolved_at', { ascending: false, nullsFirst: true }).order('blocks_work', { ascending: false })
      .order('needed_by', { ascending: true, nullsFirst: false }).order('created_at', { ascending: false }).order('id', { ascending: false })
      .range(firstDecision, firstDecision + decisionPageSize).overrideTypes<ProjectDecision[], { merge: false }>(),
    activeDrawings().order('issued_on', { ascending: false }).order('recorded_at', { ascending: false }).limit(40),
    isEnquiryId(decisionDrawing) ? activeDrawings().eq('id', decisionDrawing).maybeSingle<DrawingReference>() : null,
    db.from('studio_project_updates').select('id,title,note,image_url,visible,created_at')
      .eq('project_id', id).order('created_at', { ascending: false }).limit(20),
    db.from('studio_project_decisions').select('id,title,status,client_visible,needed_by')
      .eq('project_id', id).eq('status', 'open').order('created_at', { ascending: false }).limit(50),
    getEnquiries().catch(() => []),
    db.from('studio_issued_documents')
      .select('id,number,template_title,version,status,issued_on,sent_at,client_name,client_email,created_at')
      .eq('project_id', id).order('created_at', { ascending: false }).limit(100),
    db.from('studio_project_decisions').select('id,title,detail,status,blocks_work,needed_by')
      .eq('project_id', id).eq('status', 'open').eq('blocks_work', true)
      .order('needed_by', { ascending: true, nullsFirst: false }).order('created_at', { ascending: false })
      .order('id', { ascending: false }).limit(1).overrideTypes<ProjectBlocker[], { merge: false }>(),
    db.from('studio_project_decisions').select('id,title,status,kind,outcome_evidence,outcome_on,resolved_at,resolved_by')
      .eq('project_id', id).neq('status', 'open').order('resolved_at', { ascending: false, nullsFirst: false })
      .order('id', { ascending: false }).limit(decisionHistorySize).overrideTypes<ProjectOutcome[], { merge: false }>(),
    isEnquiryId(focusDecision) ? db.from('studio_project_decisions').select(decisionDetails)
      .eq('project_id', id).eq('id', focusDecision).maybeSingle<ProjectDecision>() : null,
    (owner ? expenses : expenses.eq('submitted_by', uid)).overrideTypes<ProjectExpenseRow[], { merge: false }>(),
    db.from('studio_sourcing_items').select('id,title,supplier,status,order_ref,expected_on,delivery_confirmed_on')
      .eq('project_id', id).is('voided_at', null).in('status', ['ordered', 'delivered', 'installed'])
      .order('committed_on', { ascending: false, nullsFirst: false }).order('id').limit(projectCostListSize)
      .overrideTypes<ProjectOrderRow[], { merge: false }>()
  ]);
  const documentRows = (issuedDocuments.data ?? []) as Omit<IssuedRow, 'delivery'>[];
  const deliveries = documentRows.length
    ? await db.from('studio_outbox').select('document_id,status,provider_id,sent_at,failure_reason,recipient')
      .in('document_id', documentRows.map((row) => row.id)).overrideTypes<
        ({ document_id: string } & IssuedDelivery)[], { merge: false }>()
    : { data: [] as ({ document_id: string } & IssuedDelivery)[], error: null };
  if (project.error || activity.error || review.error) {
    return <Shell active="projects" owner={owner}><p className="notice" role="alert">The project could not be loaded. Check the Studio Desk database and refresh.</p></Shell>;
  }
  if (!project.data) notFound();
  const record = project.data as Project;
  const scopeEnabled = featureVisible('F14', { uid, role: owner ? 'owner' : 'staff', owner, enabled: true, aal }, process.env);
  const scopeBaselineResult = scopeEnabled ? await db.from('studio_scope_baseline').select('*')
    .eq('project_id', id).order('version', { ascending: false }).limit(1).maybeSingle() : null;
  const scopeSignalsResult = scopeEnabled ? await db.from('studio_scope_signal').select('*')
    .eq('project_id', id).order('created_at', { ascending: false }).limit(50) : null;
  const scopeBaseline = scopeBaselineResult?.data ?? null;
  const scopeSignals = (scopeSignalsResult?.data ?? []) as Record<string, unknown>[];

  await ensureProjectWorkflow(db, record);
  await syncProjectWorkflow(db, record.id);
  const wfToday = londonToday();
  const [wfTracksResult, wfStagesResult, wfItemsResult, wfRunsResult, wfContractsResult, wfScopeResult] = await Promise.all([
    db.from('studio_project_tracks').select('id,template_key,label,kind,status').eq('project_id', id),
    db.from('studio_project_stages').select('id,track_id,sequence,stage_key,title,summary,status,billing_group').eq('project_id', id).order('sequence'),
    db.from('studio_project_stage_items').select('id,stage_id,sequence,item_key,title,client_label,completion,done').eq('project_id', id).order('sequence'),
    db.from('studio_stage_billing_runs').select('label,amount_pence,invoice_id,created_at').eq('project_id', id).order('created_at', { ascending: false }),
    db.from('studio_contract_revisions').select('version,status').eq('project_id', id).order('version', { ascending: false }).limit(1),
    db.from('studio_scope_requests').select('reason,further_payment_pence,invoice_id,created_at').eq('project_id', id).eq('disposition', 'out_of_scope').order('created_at', { ascending: false })
  ]);
  let workflowPanel: ReactNode;
  if (wfTracksResult.error || wfStagesResult.error || wfItemsResult.error || wfRunsResult.error || wfContractsResult.error) {
    workflowPanel = <section className="panel" id="project-workflow"><p role="alert">Workflow records are unavailable. Apply migration 20261229090000_project_workflow_billing.sql, then refresh.</p></section>;
  } else {
    const wfTracks = (wfTracksResult.data ?? []) as { id: string; template_key: string; label: string; kind: 'primary' | 'addon'; status: 'active' | 'complete' }[];
    const wfStages = (wfStagesResult.data ?? []) as { id: string; track_id: string; sequence: number; stage_key: string; title: string; summary: string; status: 'pending' | 'active' | 'complete'; billing_group: string | null }[];
    const wfItems = (wfItemsResult.data ?? []) as { id: string; stage_id: string; sequence: number; item_key: string; title: string; client_label: string; completion: string; done: boolean }[];
    const primaryTrack = wfTracks.find((track) => track.kind === 'primary');
    if (!primaryTrack) {
      workflowPanel = <section className="panel" id="project-workflow"><p className="empty">This project has no workflow stages yet. Open the workflow page to check the setup.</p><Link className="button secondary" href={`/projects/${id}/workflow`}>Open workflow</Link></section>;
    } else {
      const primaryView: WorkflowTrackView = {
        id: primaryTrack.id, template_key: primaryTrack.template_key as WorkflowKey, label: primaryTrack.label,
        kind: 'primary', status: primaryTrack.status,
        stages: wfStages.filter((stage) => stage.track_id === primaryTrack.id).map((stage) => ({
          id: stage.id, key: stage.stage_key, title: stage.title, summary: stage.summary, sequence: stage.sequence,
          status: stage.status, billing_group: stage.billing_group,
          items: wfItems.filter((entry) => entry.stage_id === stage.id).map((entry) => ({
            id: entry.id, key: entry.item_key, title: entry.title, client_label: entry.client_label,
            completion: entry.completion as CompletionCode, done: entry.done
          }))
        }))
      };
      const progress = workflowProgress(primaryView);
      const contracts = (wfContractsResult.data ?? []) as { version: number; status: string }[];
      const runs = (wfRunsResult.data ?? []) as { label: string; amount_pence: number; invoice_id: string | null; created_at: string }[];
      const extraRequests = (wfScopeResult.data ?? []) as { reason: string; further_payment_pence: number | null; invoice_id: string | null; created_at: string }[];
      const invoiceIds = [...new Set([...runs, ...extraRequests].map((row) => row.invoice_id).filter((value): value is string => Boolean(value)))];
      const invoiceResult = invoiceIds.length ? await db.rpc('studio_project_billing_status', { p_project: id }) : { data: [], error: null };
      const invoices = new Map<string, { invoice_id: string; reference: string | null; status: string; amount_pence: number; paid_pence: number; due_on: string | null; voided_at: string | null }>();
      for (const invoice of (invoiceResult.data ?? []) as { invoice_id: string; reference: string | null; status: string; amount_pence: number; paid_pence: number; due_on: string | null; voided_at: string | null }[]) {
        invoices.set(invoice.invoice_id, invoice);
      }
      const stateOf = (invoiceId: string | null) => {
        const invoice = invoiceId ? invoices.get(invoiceId) : undefined;
        return { ...billingState(invoice, wfToday), reference: invoice?.reference ?? null };
      };
      const bills: WorkflowSummaryBill[] = [
        ...runs.map((run) => {
          const state = stateOf(run.invoice_id);
          return { label: run.label, amount_pence: run.amount_pence, state: state.label, tone: state.tone, reference: state.reference, invoice_id: run.invoice_id, created_at: run.created_at };
        }),
        ...extraRequests.filter((request) => request.further_payment_pence).map((request) => {
          const state = stateOf(request.invoice_id);
          return { label: `Extra payment: ${request.reason.slice(0, 80)}`, amount_pence: request.further_payment_pence ?? 0, state: state.label, tone: state.tone, reference: state.reference, invoice_id: request.invoice_id, created_at: request.created_at };
        })
      ].sort((a, b) => b.created_at.localeCompare(a.created_at)).map(({ created_at: _createdAt, ...bill }) => bill);
      workflowPanel = <ProjectWorkflowSummary projectId={id} label={primaryTrack.label} progress={progress}
        contract={contracts[0] ?? null} bills={bills} />;
    }
  }
  return <Shell active="projects" owner={owner}>
    <ProjectOverview project={record} activity={(activity.data ?? []) as ProjectActivity[]}
      review={review.data as ProjectReview | null} model={modelConfigured()} owner={owner} notice={notice}
      statusPanel={<ProjectStatusOverview project={record} blockers={blockers.error ? null : blockers.data ?? []} />} />
    {workflowPanel}
    <Link className="button secondary" href={`/projects/${id}/workflow`}>Workflow, contracts and billing</Link>
    <Link className="button secondary" href={`/projects/${id}/client-viewer`}>Client viewer</Link>
    <Link className="button secondary" href={`/projects/${id}/promises`}>Client promises and due dates</Link>
    <Link className="button secondary" href={`/projects/${id}/time`}>Labour capture</Link>
    <Link className="text-link" href={`/projects/${id}/updates`}>Weekly client updates</Link>
    <Link className="text-link" href={`/projects/${id}/permissions`}>Asset permissions</Link>
    <Link className="text-link" href={`/projects/${id}/design-context`}>Design evidence and measurements</Link>
    <DecisionRegister project={id} entries={decisionRows.error ? null : decisionRows.data ?? []} drawings={drawingOptions.data ?? []}
      preferred={selectedDrawing?.data ?? null} owner={owner} notice={decisionNotice} page={decisionPage}
      focused={focus?.data ?? null} focusRequested={Boolean(focusDecision)} />
    <ProjectDecisionHistory project={id} viewer={uid} outcomes={outcomes.error ? null : outcomes.data ?? []}
      expanded={decisionHistory === '1'} />
    <ProjectCostsAndOrders project={id} owner={owner} expenses={expenseRows.error ? null : expenseRows.data ?? []}
      orders={orderRows.error ? null : orderRows.data ?? []} />
    <IssuedDocuments unavailable={Boolean(issuedDocuments.error)}
      documents={issuedDocuments.error ? null : documentRows.map((row) => ({
        ...row, delivery: (deliveries.data ?? []).find((entry) => entry.document_id === row.id) ?? null
      }))} />
    <DrawingIssues project={id} issues={drawingIssues.error ? null : drawingIssues.data ?? []} owner={owner} notice={drawing} page={drawingPage} />
    <ClientPortalPanel project={project.data as unknown as PortalProject}
      updates={portalUpdates.error ? null : (portalUpdates.data ?? []) as PortalUpdateRow[]}
      decisions={(portalDecisions.data ?? []) as PortalDecisionRow[]}
      enquiries={(enquiries as { id: string; reference: string; contact_name: string | null }[])
        .map(({ id: enquiryId, reference, contact_name }) => ({ id: enquiryId, reference, contact_name }))}
      sourceEnquiryId={(project.data as { source_enquiry_id?: string | null }).source_enquiry_id ?? null}
      owner={owner} notice={portal} linkStep={clientLink?.data?.next_step} />
    {scopeEnabled && <section className="panel" id="scope">
      <div className="panel-heading"><h2>Agreed scope and change signals</h2>
        <span className="status">{scopeBaseline ? `Baseline v${String(scopeBaseline.version)}` : 'No baseline'}</span></div>
      {notice && scopeNotices[notice] && <p className="notice" role={scopeAlertNotices.has(notice) ? 'alert' : 'status'}>{scopeNotices[notice]}</p>}
      {scopeBaselineResult?.error || scopeSignalsResult?.error ? <p role="alert">Scope records are unavailable.</p> : null}
      {scopeBaseline ? <div className="stack">
        <p>Locked baseline v{String(scopeBaseline.version)} · quote {String(scopeBaseline.quote_ref ?? '—')} · {scopeBaseline.locked_at ? 'locked' : 'not locked'}.</p>
        <p className="muted">Rooms: {Array.isArray(scopeBaseline.rooms) && scopeBaseline.rooms.length ? (scopeBaseline.rooms as string[]).join(', ') : 'None'} · Deliverables: {Array.isArray(scopeBaseline.deliverables) && scopeBaseline.deliverables.length ? (scopeBaseline.deliverables as string[]).join(', ') : 'None'}</p>
      </div> : <p className="empty">No scope baseline is locked for this project.</p>}
      {owner && <details className="project-source" open={!scopeBaseline}>
        <summary>Lock a scope baseline</summary>
        <form className="stack" action={lockScopeBaseline}>
          <input type="hidden" name="project" value={id} />
          <div className="form-grid">
            <label>Version<input name="version" type="number" min={1} required defaultValue={scopeBaseline ? Number(scopeBaseline.version) + 1 : 1} /></label>
            <label>Accepted quote reference<input name="quote_ref" required maxLength={200} /></label>
            <label>Revision allowance<input name="revision_allowance" type="number" min={0} defaultValue={2} /></label>
          </div>
          <label>Rooms (comma separated)<input name="rooms" placeholder="Kitchen, Utility" /></label>
          <label>Deliverables (comma separated)<input name="deliverables" placeholder="Layout drawings, Lighting plan" /></label>
          <label>Exclusions (comma separated)<input name="exclusions" placeholder="Structural work" /></label>
          <button className="button secondary">Lock baseline</button>
        </form>
      </details>}
      {scopeBaseline && <details className="project-source">
        <summary>Assess a change request</summary>
        <form className="stack" action={assessScopeChange}>
          <input type="hidden" name="project" value={id} />
          <input type="hidden" name="baseline_version" value={String(scopeBaseline.version)} />
          <input type="hidden" name="request_ref" value={`request:${randomUUID()}`} />
          <label>Request text<textarea name="text" rows={2} maxLength={2000} required /></label>
          <div className="form-grid">
            <label>Rooms requested<input name="rooms" placeholder="Dining room" /></label>
            <label>Deliverables requested<input name="deliverables" placeholder="Joinery drawings" /></label>
            <label>Estimated impact (pence)<input name="amount_pence" type="number" min={0} /></label>
          </div>
          <label className="checkbox"><input type="checkbox" name="is_revision" value="yes" /> This is a revision round</label>
          <label className="checkbox"><input type="checkbox" name="is_studio_error" value="yes" /> Correction of a studio error (non-chargeable)</label>
          {owner && <label className="checkbox"><input type="checkbox" name="confirm_hold" value="yes" /> Confirm a commercial hold if this is a possible extra</label>}
          <button className="button secondary">Assess change</button>
        </form>
      </details>}
      {scopeSignals.length > 0 && <ul className="enquiry-list">{scopeSignals.map((signal) => <li key={String(signal.id)}>
        <div className="enquiry-row">
          <div><small>{String(signal.disposition)} · v{String(signal.revision ?? 1)}</small><strong>{String(signal.source_ref)}</strong></div>
          <div><small>Hold work</small><strong>{signal.hold_work ? 'Yes' : 'No'}</strong></div>
          <div><small>Estimated impact</small><strong>{signal.estimated_impact_pence === null || signal.estimated_impact_pence === undefined ? '—' : `£${(Number(signal.estimated_impact_pence) / 100).toFixed(2)}`}</strong></div>
          <div><small>Clauses</small><strong>{Array.isArray(signal.clause_refs) ? (signal.clause_refs as string[]).join(', ') : '—'}</strong></div>
        </div>
        {owner && <form className="stack" action={confirmScopeSignal}>
          <input type="hidden" name="project" value={id} />
          <input type="hidden" name="signal" value={String(signal.id)} />
          <div className="form-grid">
            <label>Classification<select name="disposition" defaultValue={String(signal.disposition)}>
              <option value="in_scope">In scope</option><option value="possible_extra">Possible extra</option>
              <option value="unclear">Unclear</option><option value="dismissed">Dismissed</option>
              <option value="scope_change">Scope change</option><option value="non_chargeable">Non-chargeable</option>
            </select></label>
            <label className="checkbox"><input type="checkbox" name="hold_work" value="yes" defaultChecked={Boolean(signal.hold_work)} /> Hold work</label>
          </div>
          <button className="button secondary">Confirm classification</button>
        </form>}
      </li>)}</ul>}
    </section>}
  </Shell>;
}
