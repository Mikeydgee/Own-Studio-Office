import { randomUUID } from 'node:crypto';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireMember } from '../../../lib/access';
import { modelConfigured } from '../../../lib/config';
import { getEnquiries } from '../../../lib/enquiries';
import { clientLinkPreview, type PortalProject } from '../../../lib/client-portal';
import { expenseSummary, formatExpensePounds, type Expense } from '../../../lib/finance';
import {
  formatSourcingTotal, procurementSummary, sourcingDeliveryUnconfirmed, sourcingLate, sourcingLateReason, type SourcingItem
} from '../../../lib/sourcing';
import {
  parseProjectPanel, projectAttention, stages,
  type Project, type ProjectActivity, type ProjectDrawingRef, type ProjectReview
} from '../../../lib/project';
import type { DrawingReference, ProjectDecision } from '../../../lib/project-decisions';
import { isEnquiryId } from '../../../lib/studio';
import { londonTime } from '../../../lib/studio-time';
import { Shell } from '../../shell';
import { RefreshWorkspace } from '../../refresh-workspace';
import { ProjectOverview } from '../views';
import { ClientPortalPanel, type PortalDecisionRow, type PortalUpdateRow } from '../portal-forms';
import { DrawingIssues } from '../drawing-issues';
import { DecisionRegister } from '../decision-register';
import { decisionPageSize, drawingPageSize } from '../project-limits';
import { IssuedDocuments, type IssuedDelivery, type IssuedRow } from '../issued-documents';
import {
  ProjectCostsAndOrders, ProjectDecisionHistory, ProjectStatusOverview, decisionHistorySize, projectCostListSize,
  type ProjectExpenseRow, type ProjectOrderRow
} from '../project-context';
import type { ProjectBlocker, ProjectOutcome } from '../project-context-data';
import { featureVisible } from '../../../lib/rollout/flags';
import { londonToday } from '../../../lib/growth';
import { billingState, workflowProgress, type CompletionCode, type WorkflowKey, type WorkflowTrackView } from '../../../lib/project-workflow';
import { ensureProjectWorkflow, syncProjectWorkflow } from '../../../lib/project-workflow-server';
import { ProjectWorkflowSummary, type WorkflowSummaryBill } from './workflow/summary';
import { assessScopeChange, confirmScopeSignal, lockScopeBaseline } from './scope-actions';
import { drawingGateForProject } from '../../../lib/drawing-gate-server';
import styles from '../projects.module.css';

export const dynamic = 'force-dynamic';

type EnquirySummaryRow = { id: string; reference: string; contact_name: string | null };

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

const decisionSelect = `id,title,detail,kind,needed_by,blocks_work,cost_impact_pence,programme_days,status,
  outcome_evidence,outcome_on,version,drawing:studio_drawing_issues!studio_decision_project_drawing(id,drawing_ref,revision,voided_at)`;

export default async function ProjectDetail({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{
    notice?: string; drawing?: string; issues?: string; decisions?: string; decisionNotice?: string;
    decisionDrawing?: string; portal?: string; panel?: string; decision?: string; issue?: string; field?: string;
    focusDecision?: string; decisionHistory?: string;
  }>
}) {
  const { db, owner, uid, aal } = await requireMember();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const {
    notice, drawing, issues, decisions, decisionNotice, decisionDrawing, portal, panel, decision, issue, field,
    focusDecision: focusDecisionParam, decisionHistory
  } = query;
  if (!isEnquiryId(id)) notFound();
  const today = londonTime().date;
  const drawingPage = issues && /^\d{1,6}$/.test(issues) ? Number(issues) : 0;
  const firstIssue = drawingPage * drawingPageSize;
  const decisionPage = decisions && /^\d{1,6}$/.test(decisions) ? Number(decisions) : 0;
  const firstDecision = decisionPage * decisionPageSize;
  const initialPanel = parseProjectPanel({ panel, decision, issue, field });
  const focusDecisionId = focusDecisionParam && isEnquiryId(focusDecisionParam) ? focusDecisionParam
    : initialPanel?.decision && isEnquiryId(initialPanel.decision) ? initialPanel.decision : null;
  const activeDrawings = () => db.from('studio_drawing_issues').select('id,drawing_ref,revision,voided_at')
    .eq('project_id', id).is('voided_at', null);
  const expenseList = db.from('studio_expenses').select('id,supplier,document_date,amount_pence,status')
    .eq('project_id', id).is('voided_at', null)
    .order('document_date', { ascending: false }).order('id').limit(projectCostListSize);

  const [project, activity, review, clientLink, drawingIssues, decisionRows, drawingOptions, selectedDrawing,
    portalUpdates, portalDecisions, enquiriesResult, issuedDocuments, blockers, outcomes, focus, expenseRows, orderRows,
    openDecisions, drawingRefs, linkedTasks, sourcingItems, expenses] = await Promise.all([
    db.from('studio_projects').select('*').eq('id', id).maybeSingle(),
    db.from('studio_project_activity').select('id,actor,text,created_at')
      .eq('project_id', id).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(8),
    db.from('studio_tasks').select('id,status,project_proposal,project_version')
      .eq('project_id', id).in('status', ['queued', 'running', 'review', 'failed'])
      .order('created_at', { ascending: false }).limit(1).maybeSingle(),
    owner ? db.from('studio_client_links').select('next_step,expires_at').eq('project_id', id)
      .is('revoked_at', null).gt('expires_at', new Date().toISOString()).maybeSingle() : null,
    db.from('studio_drawing_issues').select('id,drawing_ref,revision,issued_on,email_subject,voided_at,issue_purpose,survey_room').eq('project_id', id)
      .order('issued_on', { ascending: false }).order('recorded_at', { ascending: false }).order('id', { ascending: false })
      .range(firstIssue, firstIssue + drawingPageSize),
    db.from('studio_project_decisions').select(decisionSelect)
      .eq('project_id', id).order('resolved_at', { ascending: false, nullsFirst: true }).order('blocks_work', { ascending: false })
      .order('needed_by', { ascending: true, nullsFirst: false }).order('created_at', { ascending: false }).order('id', { ascending: false })
      .range(firstDecision, firstDecision + decisionPageSize).overrideTypes<ProjectDecision[], { merge: false }>(),
    activeDrawings().order('issued_on', { ascending: false }).order('recorded_at', { ascending: false }).limit(40),
    isEnquiryId(decisionDrawing) ? activeDrawings().eq('id', decisionDrawing).maybeSingle<DrawingReference>() : null,
    db.from('studio_project_updates').select('id,title,note,image_url,visible,created_at')
      .eq('project_id', id).order('created_at', { ascending: false }).limit(20),
    db.from('studio_project_decisions').select('id,title,detail,status,client_visible,needed_by')
      .eq('project_id', id).eq('status', 'open').order('created_at', { ascending: false }).limit(50),
    getEnquiries().then((rows) => ({ rows, ok: true })).catch(() => ({ rows: [] as EnquirySummaryRow[], ok: false })),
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
    focusDecisionId ? db.from('studio_project_decisions').select(decisionSelect)
      .eq('project_id', id).eq('id', focusDecisionId).maybeSingle<ProjectDecision>() : null,
    (owner ? expenseList : expenseList.eq('submitted_by', uid)).overrideTypes<ProjectExpenseRow[], { merge: false }>(),
    db.from('studio_sourcing_items').select('id,title,supplier,status,order_ref,expected_on,delivery_confirmed_on')
      .eq('project_id', id).is('voided_at', null).in('status', ['ordered', 'delivered', 'installed'])
      .order('committed_on', { ascending: false, nullsFirst: false }).order('id').limit(projectCostListSize)
      .overrideTypes<ProjectOrderRow[], { merge: false }>(),
    db.from('studio_project_decisions').select(decisionSelect)
      .eq('project_id', id).eq('status', 'open').order('blocks_work', { ascending: false })
      .order('needed_by', { ascending: true, nullsFirst: false }).order('created_at', { ascending: false }).limit(100),
    db.from('studio_drawing_issues').select('id,drawing_ref,revision,issued_on,voided_at').eq('project_id', id)
      .order('issued_on', { ascending: false }).order('recorded_at', { ascending: false }).limit(100),
    db.from('studio_tasks').select('id,title,status,agent,due_at').eq('project_id', id).neq('status', 'done')
      .order('created_at', { ascending: false }).limit(10),
    db.from('studio_sourcing_items').select('id,project_id,room,title,status,price_pence,quantity,needed_on,expected_on,delivery_confirmed_on,voided_at')
      .eq('project_id', id).limit(500),
    owner ? db.from('studio_expenses')
      .select('id,project_id,sourcing_item_id,decision_id,supplier,reference,category,document_date,amount_pence,vat_pence,status,paid_on,receipt_url,notes,submitted_by,created_at,updated_at,version,voided_at,voided_by,void_reason')
      .eq('project_id', id).limit(1000) : null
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
  const drawingGate = await drawingGateForProject(db, id);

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

  const reviewRow = (review.data ?? null) as ProjectReview | null;
  const openDecisionRows = openDecisions.error ? [] : (openDecisions.data ?? []) as unknown as ProjectDecision[];
  const drawingRefRows = drawingRefs.error ? [] : (drawingRefs.data ?? []) as ProjectDrawingRef[];
  const signalsUnavailable = [
    openDecisions.error ? 'decisions' : '', drawingRefs.error ? 'drawings' : ''
  ].filter(Boolean);
  // When a signal fails, do not claim the studio is clear: only compute the
  // attention list when both sources loaded.
  const attention = openDecisions.error || drawingRefs.error ? undefined : projectAttention({
    project: record, decisions: openDecisionRows, drawings: drawingRefRows, review: reviewRow, owner, today
  });

  const linkedTaskRows = (linkedTasks.data ?? []) as { id: string; title: string; status: string; agent: string; due_at: string | null }[];
  const sourcingRows = (sourcingItems.data ?? []) as unknown as SourcingItem[];
  const procurement = sourcingItems.error ? null : procurementSummary(sourcingRows, today);
  const flagged = sourcingRows.filter((item) => !item.voided_at && item.status !== 'declined'
    && (sourcingLate(item, today) || sourcingDeliveryUnconfirmed(item))).slice(0, 3);

  const expensesUnavailable = Boolean(owner && expenses?.error);
  const expenseRowsAll = owner && !expensesUnavailable ? (expenses?.data ?? []) as Expense[] : null;
  const finance = expenseRowsAll ? expenseSummary(expenseRowsAll) : null;
  const activeExpenses = expenseRowsAll?.filter((row) => !row.voided_at) ?? [];
  const expenseCount = (status: Expense['status']) => activeExpenses.filter((row) => row.status === status).length;

  const linkData = (clientLink?.data ?? null) as { next_step: string; expires_at: string } | null;
  const updateRows = (portalUpdates.data ?? []) as PortalUpdateRow[];
  const portalDecisionRows = (portalDecisions.data ?? []) as PortalDecisionRow[];
  const portalProject = record as unknown as PortalProject & Pick<Project, 'current_stage' | 'progress'>;
  const clientPayment = await db.rpc('studio_project_client_payment', { p_project: id });
  const preview = clientLinkPreview({
    project: {
      title: portalProject.title, current_stage: portalProject.current_stage, progress: portalProject.progress,
      payment_status: portalProject.payment_status, signoff_status: portalProject.signoff_status
    },
    stageLabels: stages.map(([label]) => label),
    paymentStatus: clientPayment.error ? null : (clientPayment.data as string | null) ?? 'not_set',
    nextStep: linkData?.next_step ?? null,
    updates: updateRows,
    decisions: portalDecisionRows
  });

  return <Shell active="projects" owner={owner}>
    <RefreshWorkspace />
    {!drawingGate.ok && <p className="notice" role="alert">{drawingGate.message} <Link className="text-link" href={`/projects/${id}/drawings`}>Open drawings and checks</Link>.</p>}
    <ProjectOverview project={record} activity={(activity.data ?? []) as ProjectActivity[]}
      review={reviewRow} model={modelConfigured()} owner={owner} notice={notice}
      attention={attention} panel={initialPanel}
      tasks={linkedTasks.error ? undefined : linkedTaskRows} tasksUnavailable={Boolean(linkedTasks.error)}
      signalsUnavailable={signalsUnavailable}
      statusPanel={<ProjectStatusOverview project={record} blockers={blockers.error ? null : blockers.data ?? []} />} />
    {workflowPanel}
    <Link className="button secondary" href={`/projects/${id}/workflow`}>Workflow, contracts and billing</Link>
    <Link className="button secondary" href={`/projects/${id}/client-viewer`}>Client viewer</Link>
    <Link className="button secondary" href={`/projects/${id}/promises`}>Client promises and due dates</Link>
    <Link className="button secondary" href={`/projects/${id}/time`}>Labour capture</Link>
    <Link className="text-link" href={`/projects/${id}/updates`}>Weekly client updates</Link>
    <Link className="text-link" href={`/projects/${id}/permissions`}>Asset permissions</Link>
    <Link className="text-link" href={`/projects/${id}/design-context`}>Design evidence and measurements</Link>
    <Link className="text-link" href={`/projects/${id}/space-review`}>Photos, plans and space review</Link>
    <Link className="text-link" href={`/projects/${id}/drawings`}>Drawings, checks and annotations</Link>
    <Link className="text-link" href={`/projects/${id}/specification`}>Specification pack</Link>
    <DecisionRegister project={id} entries={decisionRows.error ? null : decisionRows.data ?? []}
      drawings={drawingOptions.data ?? []} preferred={selectedDrawing?.data ?? null}
      owner={owner} notice={decisionNotice} page={decisionPage} today={today}
      draftId={randomUUID()} initialPanel={initialPanel}
      focused={focus?.data ?? null} focusRequested={Boolean(focusDecisionId)} />
    <ProjectDecisionHistory project={id} viewer={uid} outcomes={outcomes.error ? null : outcomes.data ?? []}
      expanded={decisionHistory === '1'} />
    <ProjectCostsAndOrders project={id} owner={owner} expenses={expenseRows.error ? null : expenseRows.data ?? []}
      orders={orderRows.error ? null : orderRows.data ?? []} />
    <IssuedDocuments unavailable={Boolean(issuedDocuments.error)}
      documents={issuedDocuments.error ? null : documentRows.map((row) => ({
        ...row, delivery: (deliveries.data ?? []).find((entry) => entry.document_id === row.id) ?? null
      }))} />
    <section className="panel project-card" id="procurement-overview" aria-labelledby="procurement-overview-title">
      <div className="panel-heading">
        <div><p className="eyebrow">Procurement</p><h2 id="procurement-overview-title">Furniture and finishes</h2></div>
        <Link className="button secondary" href={`/sourcing?project=${id}`}>Open schedule</Link>
      </div>
      {procurement === null ? <p className={`notice ${styles.inlineNotice}`} role="alert">The procurement schedule could not be loaded. Refresh the project and try again.</p>
        : <>
          <dl className={styles.summaryGrid}>
            <div><dt>Open items</dt><dd>{procurement.open}</dd><small>{procurement.open === 1 ? 'item' : 'items'} proposed to ordered</small></div>
            <div><dt>Late</dt><dd>{procurement.late}</dd><small>Expected date has passed</small></div>
            <div><dt>Delivery not confirmed</dt><dd>{procurement.unconfirmed}</dd><small>Ordered without supplier date</small></div>
            <div><dt>Committed value</dt><dd>{formatSourcingTotal(procurement.committedPence, procurement.committedUnpriced)}</dd><small>Ordered, delivered or installed</small></div>
          </dl>
          {flagged.length ? <ul className={styles.flagList} aria-label="Procurement items needing attention">
            {flagged.map((item) => <li key={item.id}>
              <strong>{item.title}</strong>
              <span>{item.room} · {sourcingLate(item, today) ? sourcingLateReason(item, today) : sourcingDeliveryUnconfirmed(item) ? 'Ordered, but the supplier has not confirmed delivery yet.' : ''}</span>
            </li>)}
          </ul> : <p className={styles.panelNote}>{sourcingRows.some((item) => !item.voided_at) ? 'No item is late or waiting for delivery confirmation.' : 'No furniture, finishes or samples are on this project schedule yet.'}</p>}
          <p className={styles.panelNote}>The schedule tracks quantities, finishes, samples, orders and delivery for this project. <Link className="text-link" href={`/sourcing?project=${id}`}>Open the full schedule and buying view</Link>.</p>
        </>}
    </section>
    <section className="panel project-card" id="project-costs-overview" aria-labelledby="project-costs-overview-title">
      <div className="panel-heading">
        <div><p className="eyebrow">Finance</p><h2 id="project-costs-overview-title">Project costs</h2></div>
        {owner
          ? <Link className="button secondary" href={`/finance?project=${id}`}>Open finance</Link>
          : <Link className="button secondary" href={`/finance?project=${id}&add=1`}>Submit an expense</Link>}
      </div>
      {!owner
        ? <p className={styles.panelNote}>Only the studio owner sees the project ledger, totals and CSV. You can submit an expense for this project and see the state of your own submissions in Expenses.</p>
        : expensesUnavailable || finance === null
          ? <p className={`notice ${styles.inlineNotice}`} role="alert">Project costs could not be loaded. Refresh the project and try again.</p>
          : <>
            <dl className={styles.summaryGrid}>
              <div><dt>Open commitments</dt><dd>{formatExpensePounds(finance.committedPence)}</dd><small>{expenseCount('committed')} committed {expenseCount('committed') === 1 ? 'row' : 'rows'}, not yet invoiced</small></div>
              <div><dt>Invoices to pay</dt><dd>{formatExpensePounds(finance.invoicedPence)}</dd><small>{expenseCount('invoiced')} invoiced {expenseCount('invoiced') === 1 ? 'row' : 'rows'}, not yet paid</small></div>
              <div><dt>Paid</dt><dd>{formatExpensePounds(finance.paidPence)}</dd><small>{expenseCount('paid')} cleared {expenseCount('paid') === 1 ? 'payment' : 'payments'}</small></div>
              <div><dt>Records</dt><dd>{finance.count}</dd><small>{finance.evidenceCount ? `${finance.evidenceCount} without a receipt link` : 'All invoiced rows have a receipt link'}</small></div>
            </dl>
            <p className={styles.panelNote}>{finance.count
              ? 'Totals exclude voided rows. Open commitments and unpaid invoices are current across all dates.'
              : 'No expenses are recorded for this project yet.'} <Link className="text-link" href={`/finance?project=${id}`}>Open the project ledger</Link>.</p>
          </>}
    </section>
    <DrawingIssues project={id} issues={drawingIssues.error ? null : drawingIssues.data ?? []} owner={owner} notice={drawing} page={drawingPage}
      initialPanel={initialPanel} />
    <ClientPortalPanel project={portalProject} updates={portalUpdates.error ? null : updateRows}
      decisions={portalDecisionRows} decisionsUnavailable={Boolean(portalDecisions.error)}
      enquiries={enquiriesResult.rows
        .map(({ id: enquiryId, reference, contact_name }) => ({ id: enquiryId, reference, contact_name }))}
      enquiriesUnavailable={!enquiriesResult.ok}
      sourceEnquiryId={record.source_enquiry_id ?? null}
      owner={owner} notice={portal} linkStep={linkData?.next_step} hasLink={Boolean(linkData)}
      expiresAt={linkData?.expires_at ?? null} clientPreview={preview} initialPanel={initialPanel} />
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
