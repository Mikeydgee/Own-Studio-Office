import { Projects } from './view';
import { requireMember } from '../../lib/access';
import { linkConfigured } from '../../lib/config';
import { getProjects } from '../../lib/projects';
import type { Project } from '../../lib/studio';
import { Shell } from '../shell';

export const dynamic = 'force-dynamic';

export default async function ProjectPage() {
  const { owner } = await requireMember();
  let rows: Project[] = [];
  let unavailable = false;
  try { rows = await getProjects(); } catch { unavailable = true; }
  return <Shell active="projects" owner={owner}><Projects rows={rows} configured={linkConfigured()} unavailable={unavailable} /></Shell>;
}
