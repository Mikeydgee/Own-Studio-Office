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

export const dynamic = 'force-dynamic';

export default async function ProjectDetail({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ notice?: string; drawing?: string; issues?: string;
    decisions?: string; decisionNotice?: string; decisionDrawing?: string; portal?: string }>
}) {
  const { db, owner } = await requireMember();
  const [{ id }, { notice, drawing, issues, decisions, decisionNotice, decisionDrawing, portal }] = await Promise.all([params, searchParams]);
  if (!isEnquiryId(id)) notFound();
  const drawingPage = issues && /^\d{1,6}$/.test(issues) ? Number(issues) : 0;
  const firstIssue = drawingPage * drawingPageSize;
  const decisionPage = decisions && /^\d{1,6}$/.test(decisions) ? Number(decisions) : 0;
  const firstDecision = decisionPage * decisionPageSize;
  const activeDrawings = () => db.from('studio_drawing_issues').select('id,drawing_ref,revision,voided_at')
    .eq('project_id', id).is('voided_at', null);
  const [project, activity, review, clientLink, drawingIssues, decisionRows, drawingOptions, selectedDrawing, portalUpdates, portalDecisions, enquiries, issuedDocuments] = await Promise.all([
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
    db.from('studio_project_decisions').select(`id,title,detail,kind,needed_by,blocks_work,cost_impact_pence,programme_days,status,
      outcome_evidence,outcome_on,version,drawing:studio_drawing_issues!studio_decision_project_drawing(id,drawing_ref,revision,voided_at)`)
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
      .eq('project_id', id).order('created_at', { ascending: false }).limit(100)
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
  return <Shell active="projects" owner={owner}>
    <ProjectOverview project={project.data as Project} activity={(activity.data ?? []) as ProjectActivity[]}
      review={review.data as ProjectReview | null} model={modelConfigured()} owner={owner} notice={notice} />
    <Link className="button secondary" href={`/projects/${id}/promises`}>Client promises and due dates</Link>
    <Link className="text-link" href={`/projects/${id}/design-context`}>Design evidence and measurements</Link>
    <DecisionRegister project={id} entries={decisionRows.error ? null : decisionRows.data ?? []} drawings={drawingOptions.data ?? []}
      preferred={selectedDrawing?.data ?? null} owner={owner} notice={decisionNotice} page={decisionPage} />
    <section className="panel" id="procurement">
      <div className="panel-heading">
        <div><p className="eyebrow">Procurement</p><h2>Furniture and finishes</h2></div>
        <Link className="button secondary" href={`/sourcing?project=${id}`}>Open schedule</Link>
      </div>
      <p className="integration-note">Track quantities, finishes, samples, orders, expected delivery and installation for this project.</p>
    </section>
    <section className="panel" id="costs">
      <div className="panel-heading">
        <div><p className="eyebrow">Finance</p><h2>Project costs</h2></div>
        <Link className="button secondary" href={`/finance?project=${id}`}>Open finance</Link>
      </div>
      <p className="integration-note">Submit a receipt or review what has been committed, invoiced and paid for this project.</p>
    </section>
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
