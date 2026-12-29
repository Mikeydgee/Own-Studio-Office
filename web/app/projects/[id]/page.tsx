import { randomUUID } from 'node:crypto';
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
import { DrawingIssues, drawingPageSize } from '../drawing-issues';
import { DecisionRegister, decisionPageSize } from '../decision-register';
import styles from '../projects.module.css';

export const dynamic = 'force-dynamic';

const decisionSelect = `id,title,detail,kind,needed_by,blocks_work,cost_impact_pence,programme_days,status,
  outcome_evidence,outcome_on,version,drawing:studio_drawing_issues!studio_decision_project_drawing(id,drawing_ref,revision,voided_at)`;

export default async function ProjectDetail({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{
    notice?: string; drawing?: string; issues?: string; decisions?: string; decisionNotice?: string;
    decisionDrawing?: string; portal?: string; panel?: string; decision?: string; issue?: string; field?: string;
  }>
}) {
  const { db, owner } = await requireMember();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const { notice, drawing, issues, decisions, decisionNotice, decisionDrawing, portal, panel, decision, issue, field } = query;
  if (!isEnquiryId(id)) notFound();
  const today = londonTime().date;
  const drawingPage = issues && /^\d{1,6}$/.test(issues) ? Number(issues) : 0;
  const firstIssue = drawingPage * drawingPageSize;
  const decisionPage = decisions && /^\d{1,6}$/.test(decisions) ? Number(decisions) : 0;
  const firstDecision = decisionPage * decisionPageSize;
  const initialPanel = parseProjectPanel({ panel, decision, issue, field });
  const activeDrawings = () => db.from('studio_drawing_issues').select('id,drawing_ref,revision,voided_at')
    .eq('project_id', id).is('voided_at', null);
  const [project, activity, review, clientLink, drawingIssues, decisionRows, drawingOptions, selectedDrawing,
    portalUpdates, portalDecisions, enquiries, openDecisions, drawingRefs, linkedTasks, sourcingItems, expenses, focusDecision] = await Promise.all([
    db.from('studio_projects').select('*').eq('id', id).maybeSingle(),
    db.from('studio_project_activity').select('id,actor,text,created_at')
      .eq('project_id', id).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(8),
    db.from('studio_tasks').select('id,status,project_proposal,project_version')
      .eq('project_id', id).in('status', ['queued', 'running', 'review', 'failed'])
      .order('created_at', { ascending: false }).limit(1).maybeSingle(),
    owner ? db.from('studio_client_links').select('next_step,expires_at').eq('project_id', id).maybeSingle() : null,
    db.from('studio_drawing_issues').select('id,drawing_ref,revision,issued_on,email_subject,voided_at').eq('project_id', id)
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
    getEnquiries().catch(() => []),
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
      .eq('project_id', id).limit(1000) : null,
    initialPanel?.decision
      ? db.from('studio_project_decisions').select(decisionSelect).eq('project_id', id).eq('id', initialPanel.decision).maybeSingle()
      : null
  ]);
  if (project.error || activity.error || review.error) {
    return <Shell active="projects" owner={owner}><p className="notice" role="alert">The project could not be loaded. Check the Studio Desk database and refresh.</p></Shell>;
  }
  if (!project.data) notFound();

  const projectRow = project.data as Project;
  const reviewRow = (review.data ?? null) as ProjectReview | null;
  const openDecisionRows = openDecisions.error ? [] : (openDecisions.data ?? []) as unknown as ProjectDecision[];
  const drawingRefRows = drawingRefs.error ? [] : (drawingRefs.data ?? []) as ProjectDrawingRef[];
  const signalsUnavailable = [
    openDecisions.error ? 'decisions' : '', drawingRefs.error ? 'drawings' : ''
  ].filter(Boolean);
  // When a signal fails, do not claim the studio is clear: only compute the
  // attention list when both sources loaded.
  const attention = openDecisions.error || drawingRefs.error ? undefined : projectAttention({
    project: projectRow, decisions: openDecisionRows, drawings: drawingRefRows, review: reviewRow, owner, today
  });

  const linkedTaskRows = (linkedTasks.data ?? []) as { id: string; title: string; status: string; agent: string; due_at: string | null }[];
  const sourcingRows = (sourcingItems.data ?? []) as unknown as SourcingItem[];
  const procurement = sourcingItems.error ? null : procurementSummary(sourcingRows, today);
  const flagged = sourcingRows.filter((item) => !item.voided_at && item.status !== 'declined'
    && (sourcingLate(item, today) || sourcingDeliveryUnconfirmed(item))).slice(0, 3);

  const expensesUnavailable = Boolean(owner && expenses?.error);
  const expenseRows = owner && !expensesUnavailable ? (expenses?.data ?? []) as Expense[] : null;
  const finance = expenseRows ? expenseSummary(expenseRows) : null;
  const activeExpenses = expenseRows?.filter((row) => !row.voided_at) ?? [];
  const expenseCount = (status: Expense['status']) => activeExpenses.filter((row) => row.status === status).length;

  const linkData = (clientLink?.data ?? null) as { next_step: string; expires_at: string } | null;
  const updateRows = (portalUpdates.data ?? []) as PortalUpdateRow[];
  const portalDecisionRows = (portalDecisions.data ?? []) as PortalDecisionRow[];
  const portalProject = project.data as unknown as PortalProject & Pick<Project, 'current_stage' | 'progress'>;
  const preview = clientLinkPreview({
    project: {
      title: portalProject.title, current_stage: portalProject.current_stage, progress: portalProject.progress,
      payment_status: portalProject.payment_status, signoff_status: portalProject.signoff_status
    },
    stageLabels: stages.map(([label]) => label),
    nextStep: linkData?.next_step ?? null,
    updates: updateRows,
    decisions: portalDecisionRows
  });

  return <Shell active="projects" owner={owner}>
    <RefreshWorkspace />
    <ProjectOverview project={projectRow} activity={(activity.data ?? []) as ProjectActivity[]}
      review={reviewRow} model={modelConfigured()} owner={owner} notice={notice}
      attention={attention} panel={initialPanel}
      tasks={linkedTasks.error ? undefined : linkedTaskRows} tasksUnavailable={Boolean(linkedTasks.error)}
      signalsUnavailable={signalsUnavailable} />
    <DecisionRegister project={id} entries={decisionRows.error ? null : decisionRows.data ?? []}
      drawings={drawingOptions.data ?? []} preferred={selectedDrawing?.data ?? null}
      owner={owner} notice={decisionNotice} page={decisionPage} today={today}
      draftId={randomUUID()} initialPanel={initialPanel}
      focus={(focusDecision?.data ?? null) as unknown as ProjectDecision | null} />
    <section className="panel project-card" id="procurement" aria-labelledby="procurement-title">
      <div className="panel-heading">
        <div><p className="eyebrow">Procurement</p><h2 id="procurement-title">Furniture and finishes</h2></div>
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
    <section className="panel project-card" id="costs" aria-labelledby="costs-title">
      <div className="panel-heading">
        <div><p className="eyebrow">Finance</p><h2 id="costs-title">Project costs</h2></div>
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
      enquiries={(enquiries as { id: string; reference: string; contact_name: string | null }[])
        .map(({ id: enquiryId, reference, contact_name }) => ({ id: enquiryId, reference, contact_name }))}
      sourceEnquiryId={projectRow.source_enquiry_id ?? null}
      owner={owner} notice={portal} linkStep={linkData?.next_step} hasLink={Boolean(linkData)}
      expiresAt={linkData?.expires_at ?? null} clientPreview={preview} initialPanel={initialPanel} />
  </Shell>;
}
