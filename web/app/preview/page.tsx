import { notFound } from 'next/navigation';
import { Dashboard, type DashboardParams } from '../dashboard';
import { Integrations } from '../integrations/view';
import { Enquiries } from '../enquiries/view';
import { OfficeView } from '../office/view';
import { ProjectIndex, ProjectOverview } from '../projects/views';
import type { Project } from '../../lib/project';
import { Shell } from '../shell';
import { sampleEnabled } from '../../lib/web-security';
import { studioAuthConfigured } from '../../lib/config';
import type { Enquiry, Task } from '../../lib/studio';
import type { OfficeWork } from '../../lib/office';

export const dynamic = 'force-dynamic';

const fixture = { created_at: '2026-12-08T09:00:00Z', due_at: null, result: null, source_ref: null, source_email: null };
const tasks: Task[] = [
  { ...fixture, id: 'sample-brief', lane: 'eDesign', status: 'review', agent: 'pam',
    title: 'Review the bedroom brief', detail: 'The sample brief and photographs are in. The measured plan shows the wall lengths and window positions. Ceiling height is missing.',
    due_at: '2026-12-09T12:00:00Z', source_ref: 'ED-024',
    result: 'Request the ceiling height before booking the consultation.\n\nThanks for sending the photos and plan. Could you confirm the ceiling height so we can check the layout before your consultation?' },
  { ...fixture, id: 'sample-sourcing', lane: 'Home', agent: 'meredith', status: 'running',
    title: 'Compare lighting and joinery samples', detail: 'Compare the shortlisted supplier options for lead time, finish and price.', due_at: '2026-12-11T12:00:00Z' },
  { ...fixture, id: 'sample-finance', lane: 'Studio', agent: 'oscar', status: 'queued',
    title: 'Prepare the weekly money review', detail: 'Summarise cash position and flag supplier bills that need attention.' },
  { ...fixture, id: 'sample-site', lane: 'Commercial', agent: 'nick', status: 'review',
    title: 'Review the portal release notes', detail: 'Confirm that the sample project flows and notification templates have been checked.',
    result: 'The preview is ready for John to review. Confirm the intended release window and rollback plan.' }
];

const officeSampleTime = new Date('2026-12-10T10:00:00Z');
const officeWork: OfficeWork[] = tasks.flatMap(({ id, title, lane, agent, status, due_at }) => {
  if (status === 'done') return [];
  return [{ agent, open_tasks: 1, task: { id, title, lane, status, due_at,
    claimed_at: status === 'running' ? '2026-12-10T09:59:48Z' : null }, typical_draft_seconds: status === 'running' ? 26 : null }];
});

const enquiries: Enquiry[] = [
  { id: 'sample-enquiry-home', reference: 'ENQ-024', contact_name: 'Alex Sample',
    email: 'alex@example.com', phone: '01632 960123', enquiry_type: 'Residential',
    brief: 'We are looking to refresh a south-facing living room and would like advice on layout, colour and lighting.',
    status: 'New', received_at: '2026-12-08T10:00:00Z', company: null, account_status: null, account_match: 'unmatched' },
  { id: 'sample-enquiry-retail', reference: 'ENQ-025', contact_name: 'Sam Sample',
    email: 'sam@example.com', phone: '01632 960124', enquiry_type: 'Commercial',
    brief: 'We would like to discuss a new shop fit-out and an initial consultation on the proposed layout.',
    status: 'New', received_at: '2026-12-07T10:00:00Z', company: 'Sample Shop', account_status: 'active', account_match: 'matched' }
];

const sampleProject: Project = {
  id: 'sample-residential', title: 'Garden Room Residence', project_type: 'Residential',
  description: 'A considered refresh of a family home, opening up the ground floor and bringing warmth and texture into the rooms used most often.',
  rooms: ['Kitchen', 'Living room', 'Garden room'], location: 'West Bridgford, Nottingham',
  budget: '£74,000', budget_label: 'Interiors and joinery', start_date: '2026-10-06', target_date: null,
  client_name: 'Alex Sample', client_company: null, team: ['John Neal — Design Director', 'Meredith — Project Supervisor'],
  current_stage: 3, progress: 58, status: 'active', open_snags: 1, renders_url: null, signoff_status: null,
  signoff_note: null, source_ref: 'ENQ-024', source_brief: 'Refresh the kitchen, living room and garden room. Allow £74,000 for interiors and joinery.',
  version: 1
};

export default async function Preview({ searchParams }: { searchParams: Promise<DashboardParams & { project?: string }> }) {
  if (!sampleEnabled(process.env.NODE_ENV, process.env.STUDIO_DEMO_ENABLED, studioAuthConfigured())) notFound();
  const params = await searchParams;
  const active = params.view === 'integrations' ? 'integrations' :
    params.view === 'office' || params.view === 'enquiries' || params.view === 'projects' ? params.view : 'today';
  return <Shell active={active} owner preview>
    {active === 'enquiries' ? <Enquiries rows={enquiries} configured preview requested={Boolean(params.enquiry)}
      selected={enquiries.find((enquiry) => enquiry.id === params.enquiry)} /> : active === 'projects' ? params.project === sampleProject.id
      ? <ProjectOverview project={sampleProject} activity={[
        { id: 2, actor: 'Studio owner', text: 'Updated the design stage or progress.', created_at: '2026-12-08T10:00:00Z' },
        { id: 1, actor: 'Studio team', text: 'Created the project.', created_at: '2026-12-07T15:00:00Z' }
      ]} review={null} owner model={false} preview /> : <ProjectIndex rows={[sampleProject]} preview />
      : active === 'integrations' ? <Integrations preview />
      : active === 'office' ? <OfficeView work={officeWork} owner now={officeSampleTime} preview />
      : <Dashboard tasks={tasks} mail={[]} params={params} owner model={false} outbound={false} preview />}
  </Shell>;
}
