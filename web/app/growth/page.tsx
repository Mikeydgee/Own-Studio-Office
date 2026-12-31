import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';

import { enquiryFeedConfigured, getEnquiries } from '../../lib/enquiries';
import {
  londonToday, type Campaign, type GrowthReviewRecord, type Opportunity, type SocialPost
} from '../../lib/growth';
import { Shell } from '../shell';
import { GrowthView, enquiryWatch, type PipelineWatchRow } from './view';
import { GrowthRolloutPage, isGrowthRolloutView } from './rollout-page';

export const dynamic = 'force-dynamic';

export default async function Growth({ searchParams }: { searchParams: Promise<{ notice?: string; view?: string; project?: string; month?: string; code?: string }> }) {
  const params = await searchParams;
  if (isGrowthRolloutView(params.view)) {
    return <GrowthRolloutPage view={params.view} params={params} />;
  }
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const { notice } = params;
  const today = londonToday();
  const feed = getEnquiries()
    .then((rows) => ({ rows, ok: true }))
    .catch(() => ({ rows: [], ok: false }));
  const [opportunities, campaigns, social, review, pipeline, feedResult] = await Promise.all([
    db.from('studio_opportunities').select('*').order('updated_at', { ascending: false }).limit(200),
    db.from('studio_campaigns').select('*').order('created_at', { ascending: false }).limit(100),
    db.from('studio_social_posts').select('*').order('planned_on', { ascending: true }).limit(200),
    db.from('studio_growth_reviews').select('month,focus,updated_at')
      .eq('month', `${today.slice(0, 7)}-01`).maybeSingle(),
    db.from('studio_enquiries')
      .select('enquiry_id,status,status_changed_at,quote_pence,quote_sent_on').limit(500),
    feed
  ]);
  const watch = feedResult.ok && !pipeline.error
    ? enquiryWatch(feedResult.rows, (pipeline.data ?? []) as PipelineWatchRow[], today)
    : [];

  return <Shell active="growth" owner>
    <GrowthView
      notice={notice}
      today={today}
      opportunities={(opportunities.data ?? []) as Opportunity[]}
      campaigns={(campaigns.data ?? []) as Campaign[]}
      socialPosts={(social.data ?? []) as SocialPost[]}
      reviewFocus={(review.data ?? null) as GrowthReviewRecord | null}
      watch={watch}
      feedAvailable={feedResult.ok && enquiryFeedConfigured()}
      unavailable={Boolean(opportunities.error || campaigns.error || social.error || review.error || pipeline.error) || !feedResult.ok}
    />
  </Shell>;
}
