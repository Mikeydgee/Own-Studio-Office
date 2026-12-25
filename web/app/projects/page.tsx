import { requireMember } from '../../lib/access';
import { googleCalendarConfig, upcomingStudioCalendar } from '../../lib/google-calendar';
import { Shell } from '../shell';
import { StudioCalendar } from './studio-calendar';
import { ProjectIndex } from './views';

export const dynamic = 'force-dynamic';

export default async function Projects({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  const { db, owner } = await requireMember();
  const { notice } = await searchParams;
  const config = googleCalendarConfig();
  const [{ data, error }, appointments] = await Promise.all([
    db.from('studio_projects').select('id,title,project_type,location,current_stage,status')
      .order('updated_at', { ascending: false }).limit(100),
    config ? upcomingStudioCalendar(config).catch(() => null) : null
  ]);
  return <Shell active="projects" owner={owner}>
    <ProjectIndex rows={data ?? []} unavailable={Boolean(error)} notice={notice} owner={owner} />
    {config && <StudioCalendar appointments={appointments} owner={owner} />}
  </Shell>;
}
