import Link from 'next/link';
import { londonToday } from '../../lib/growth';
import { getFollowupRepository } from '../../lib/followup-data';
import { Shell } from '../shell';
import { FollowupsView } from './view';

export const dynamic = 'force-dynamic';

export default async function FollowUps({ searchParams }: { searchParams: Promise<{ notice?: string; page?: string }> }) {
  const repo = await getFollowupRepository();
  const { notice, page } = await searchParams;
  const duePage = typeof page === 'string' && /^[1-9]\d{0,4}$/.test(page) ? Number(page) : 1;
  const board = await repo.load(duePage);
  return <Shell active="follow-ups" owner>
    <Link className="button secondary" href="/follow-ups/promises">Due and blocked client promises</Link>
    <FollowupsView rows={board.rows} today={londonToday()} notice={notice} unavailable={board.unavailable} heldMail={board.heldMail}
      dueTotal={board.dueTotal} duePage={duePage} />
  </Shell>;
}
