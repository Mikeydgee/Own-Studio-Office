import { requireMember } from '../../lib/access';
import { googleCalendarConfig, upcomingStudioCalendar } from '../../lib/google-calendar';
import { londonTime } from '../../lib/studio-time';
import { Shell } from '../shell';
import { StudioCalendar } from './studio-calendar';
import { ProjectIndex } from './views';

export const dynamic = 'force-dynamic';

export default async function Projects({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  const { db, owner } = await requireMember();
  const { notice } = await searchParams;
  const config = googleCalendarConfig();
  const today = londonTime().date;
  const [{ data, error }, appointments, openDecisions] = await Promise.all([
    (async () => {
      const first = await db.from('studio_projects')
        .select('id,title,project_type,workflow_key,location,current_stage,status,progress,client_name,cover_image_path,renders_url')
        .order('updated_at', { ascending: false }).limit(100);
      if (!first.error || first.error.code !== '42703') return first;
      return db.from('studio_projects')
        .select('id,title,project_type,workflow_key,location,current_stage,status,progress,client_name,renders_url')
        .order('updated_at', { ascending: false }).limit(100);
    })(),
    config ? upcomingStudioCalendar(config).catch(() => null) : null,
    db.from('studio_project_decisions').select('project_id,blocks_work,needed_by').eq('status', 'open').limit(1000)
  ]);
  const signals: Record<string, { blocking: number; overdue: number }> = {};
  for (const row of (openDecisions.data ?? []) as { project_id: string; blocks_work: boolean; needed_by: string | null }[]) {
    const entry = signals[row.project_id] ?? { blocking: 0, overdue: 0 };
    if (row.blocks_work) entry.blocking += 1;
    if (row.needed_by !== null && row.needed_by < today) entry.overdue += 1;
    signals[row.project_id] = entry;
  }
  return <Shell active="projects" owner={owner}>
    <ProjectIndex rows={data ?? []} unavailable={Boolean(error)} notice={notice} owner={owner}
      signals={openDecisions.error ? undefined : signals} />
    {config && <StudioCalendar appointments={appointments} owner={owner} />}
  </Shell>;
}
