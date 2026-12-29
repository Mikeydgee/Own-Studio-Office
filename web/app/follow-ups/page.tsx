import { outboundProblem } from '../../lib/config';
import { getFollowupRepository } from '../../lib/followup-data';
import { syncFollowups } from '../../lib/followup-sync';
import { londonToday } from '../../lib/growth';
import { Shell } from '../shell';
import { FollowupsView } from './view';

export const dynamic = 'force-dynamic';

export default async function FollowUps({ searchParams }: {
  searchParams: Promise<{ notice?: string }>;
}) {
  const repo = await getFollowupRepository();
  await syncFollowups(repo);
  const { notice } = await searchParams;
  const board = await repo.load();
  const emailIssue = outboundProblem();
  return <Shell active="follow-ups" owner>
    <FollowupsView rows={board.rows} today={londonToday()} notice={notice} unavailable={board.unavailable}
      emailReady={emailIssue === null} emailIssue={emailIssue} />
  </Shell>;
}
