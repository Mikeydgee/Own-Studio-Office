import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { readTeam } from '../../lib/team-server';
import { Shell } from '../shell';
import { TeamView } from './team';

export const dynamic = 'force-dynamic';

export default async function Team() {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/');
  const { data, error } = await readTeam(db);
  return <Shell active="team" owner={owner}>
    <TeamView initial={data} unavailable={error} owner={owner} />
  </Shell>;
}
