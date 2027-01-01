import Link from 'next/link';
import { requireMember } from '../../lib/access';
import { modelConfigured, outboundProblem } from '../../lib/config';
import { londonToday } from '../../lib/growth';
import { getFollowupRepository } from '../../lib/followup-data';
import { featureVisible } from '../../lib/rollout/flags';
import { Shell } from '../shell';
import { FollowupsView } from './view';

export const dynamic = 'force-dynamic';

export default async function FollowUps({ searchParams }: { searchParams: Promise<{ notice?: string; page?: string }> }) {
  const member = await requireMember();
  const { db, owner, uid, aal } = member;
  const actor = { uid, role: owner ? 'owner' as const : 'staff' as const, owner, enabled: true, aal: aal ?? null };
  const flags = { F03: featureVisible('F03', actor), F26: featureVisible('F26', actor) };
  const repo = await getFollowupRepository();
  const { notice, page } = await searchParams;
  const duePage = typeof page === 'string' && /^[1-9]\d{0,4}$/.test(page) ? Number(page) : 1;
  const board = await repo.load(duePage);
  const [obligationsResult, aftercareResult, referralsResult] = await Promise.all([
    db.from('studio_response_obligation').select('*').in('state', ['open', 'acknowledged', 'breached']).order('due_at', { ascending: true }).limit(50),
    db.from('studio_aftercare_cycle').select('*').order('updated_at', { ascending: false }).limit(50),
    db.from('studio_referral_link').select('*').order('created_at', { ascending: false }).limit(20)
  ]);
  const emailIssue = outboundProblem();
  return <Shell active="follow-ups" owner={owner}>
    <Link className="button secondary" href="/follow-ups/promises">Due and blocked client promises</Link>
    <FollowupsView rows={board.rows} today={londonToday()} notice={notice} unavailable={board.unavailable} heldMail={board.heldMail}
      dueTotal={board.dueTotal} duePage={duePage} owner={owner} flags={flags}
      emailReady={emailIssue === null} emailIssue={emailIssue}
      aiReady={repo.path === '/follow-ups' && modelConfigured()}
      obligations={(obligationsResult.data ?? []) as Record<string, unknown>[]}
      aftercareCycles={(aftercareResult.data ?? []) as Record<string, unknown>[]}
      referrals={(referralsResult.data ?? []) as Record<string, unknown>[]}
      obligationsUnavailable={Boolean(obligationsResult.error)}
      aftercareUnavailable={Boolean(aftercareResult.error)}
      referralsUnavailable={Boolean(referralsResult.error)} />
  </Shell>;
}
