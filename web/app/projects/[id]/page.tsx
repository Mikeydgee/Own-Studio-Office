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

export const dynamic = 'force-dynamic';

const decisionDetails = `id,title,detail,kind,needed_by,blocks_work,cost_impact_pence,programme_days,status,
  outcome_evidence,outcome_on,version,drawing:studio_drawing_issues!studio_decision_project_drawing(id,drawing_ref,revision,voided_at)`;

export default async function ProjectDetail({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ notice?: string; drawing?: string; issues?: string;
    decisions?: string; decisionNotice?: string; decisionDrawing?: string; portal?: string;
    focusDecision?: string; decisionHistory?: string }>
}) {
  const { db, owner, uid } = await requireMember();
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
  return <Shell active="projects" owner={owner}>
    <ProjectOverview project={record} activity={(activity.data ?? []) as ProjectActivity[]}
      review={review.data as ProjectReview | null} model={modelConfigured()} owner={owner} notice={notice}
      statusPanel={<ProjectStatusOverview project={record} blockers={blockers.error ? null : blockers.data ?? []} />} />
    <Link className="button secondary" href={`/projects/${id}/promises`}>Client promises and due dates</Link>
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
  </Shell>;
}
