import { notFound } from 'next/navigation';
import { Dashboard, type DashboardParams } from '../dashboard';
import { Integrations } from '../integrations/view';
import { Projects } from '../projects/view';
import { Shell } from '../shell';
import { studioAuthConfigured } from '../../lib/config';
import type { Task } from '../../lib/studio';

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

export default async function Preview({ searchParams }: { searchParams: Promise<DashboardParams> }) {
  if (process.env.STUDIO_DEMO_ENABLED !== 'true' || studioAuthConfigured()) notFound();
  const params = await searchParams;
  const active = params.view === 'integrations' || params.view === 'projects' ? params.view : 'today';
  return <Shell active={active} owner preview>
    {active === 'projects' ? <Projects rows={[
      { reference: 'ED-024', lane: 'eDesign', stage: 'Brief review', updated_at: '2026-12-08T10:00:00Z' },
      { reference: 'HOME-012', lane: 'Home', stage: 'Design development', updated_at: '2026-12-07T10:00:00Z' }
    ]} configured preview /> : active === 'integrations' ? <Integrations preview />
      : <Dashboard tasks={tasks} mail={[]} params={params} owner model={false} outbound={false} preview />}
  </Shell>;
}
