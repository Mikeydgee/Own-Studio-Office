import { notFound } from 'next/navigation';
import { requireMember } from '../../../lib/access';
import { modelConfigured } from '../../../lib/config';
import type { Project, ProjectActivity, ProjectReview } from '../../../lib/project';
import { isEnquiryId } from '../../../lib/studio';
import { Shell } from '../../shell';
import { ProjectOverview } from '../views';
import { ClientLinkForm } from '../client-link-form';
import { DrawingIssues, drawingPageSize } from '../drawing-issues';

export const dynamic = 'force-dynamic';

export default async function ProjectDetail({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ notice?: string; drawing?: string; issues?: string }>
}) {
  const { db, owner } = await requireMember();
  const [{ id }, { notice, drawing, issues }] = await Promise.all([params, searchParams]);
  if (!isEnquiryId(id)) notFound();
  const drawingPage = issues && /^\d{1,6}$/.test(issues) ? Number(issues) : 0;
  const firstIssue = drawingPage * drawingPageSize;
  const [project, activity, review, clientLink, drawingIssues] = await Promise.all([
    db.from('studio_projects').select('*').eq('id', id).maybeSingle(),
    db.from('studio_project_activity').select('id,actor,text,created_at')
      .eq('project_id', id).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(8),
    db.from('studio_tasks').select('id,status,project_proposal,project_version')
      .eq('project_id', id).in('status', ['queued', 'running', 'review', 'failed'])
      .order('created_at', { ascending: false }).limit(1).maybeSingle(),
    owner ? db.from('studio_client_links').select('next_step').eq('project_id', id).maybeSingle() : null,
    db.from('studio_drawing_issues').select('id,drawing_ref,revision,issued_on,email_subject,voided_at').eq('project_id', id)
      .order('issued_on', { ascending: false }).order('recorded_at', { ascending: false }).order('id', { ascending: false })
      .range(firstIssue, firstIssue + drawingPageSize)
  ]);
  if (project.error || activity.error || review.error) {
    return <Shell active="projects" owner={owner}><p className="notice" role="alert">The project could not be loaded. Check the Studio Desk database and refresh.</p></Shell>;
  }
  if (!project.data) notFound();
  return <Shell active="projects" owner={owner}>
    <ProjectOverview project={project.data as Project} activity={(activity.data ?? []) as ProjectActivity[]}
      review={review.data as ProjectReview | null} model={modelConfigured()} owner={owner} notice={notice} />
    <DrawingIssues project={id} issues={drawingIssues.error ? null : drawingIssues.data ?? []} owner={owner} notice={drawing} page={drawingPage} />
    {owner && <ClientLinkForm id={id} step={clientLink?.data?.next_step} />}
  </Shell>;
}
