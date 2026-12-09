import { requireMember } from '../../lib/access';
import { Shell } from '../shell';
import { ProjectIndex } from './views';

export const dynamic = 'force-dynamic';

export default async function Projects({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  const { db, owner } = await requireMember();
  const { notice } = await searchParams;
  const { data, error } = await db.from('studio_projects').select('id,title,project_type,location,current_stage,status')
    .order('updated_at', { ascending: false }).limit(100);
  return <Shell active="projects" owner={owner}><ProjectIndex rows={data ?? []} unavailable={Boolean(error)} notice={notice} /></Shell>;
}
