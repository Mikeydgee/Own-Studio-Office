import { notFound } from 'next/navigation';
import { Dashboard, type DashboardParams } from '../dashboard';
import { Integrations } from '../integrations/view';
import { Enquiries } from '../enquiries/view';
import { Shell } from '../shell';
import { studioAuthConfigured } from '../../lib/config';
import type { Enquiry, Task } from '../../lib/studio';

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

export default async function Preview({ searchParams }: { searchParams: Promise<DashboardParams> }) {
  if (process.env.STUDIO_DEMO_ENABLED !== 'true' || studioAuthConfigured()) notFound();
  const params = await searchParams;
  const active = params.view === 'integrations' ? 'integrations' :
    params.view === 'enquiries' || params.view === 'projects' ? 'enquiries' : 'today';
  return <Shell active={active} owner preview>
    {active === 'enquiries' ? <Enquiries rows={enquiries} configured preview requested={Boolean(params.enquiry)}
      selected={enquiries.find((enquiry) => enquiry.id === params.enquiry)} /> : active === 'integrations' ? <Integrations preview />
      : <Dashboard tasks={tasks} mail={[]} params={params} owner model={false} outbound={false} preview />}
  </Shell>;
}
