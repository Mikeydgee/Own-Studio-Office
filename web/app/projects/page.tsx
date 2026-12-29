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
    (async () => {
      const first = await db.from('studio_projects')
        .select('id,title,project_type,workflow_key,location,current_stage,status,progress,client_name,cover_image_path,renders_url')
        .order('updated_at', { ascending: false }).limit(100);
      if (!first.error || first.error.code !== '42703') return first;
      return db.from('studio_projects')
        .select('id,title,project_type,workflow_key,location,current_stage,status,progress,client_name,renders_url')
        .order('updated_at', { ascending: false }).limit(100);
    })(),
    config ? upcomingStudioCalendar(config).catch(() => null) : null
  ]);
  return <Shell active="projects" owner={owner}>
    <ProjectIndex rows={data ?? []} unavailable={Boolean(error)} notice={notice} owner={owner} />
    {config && <StudioCalendar appointments={appointments} owner={owner} />}
  </Shell>;
}
