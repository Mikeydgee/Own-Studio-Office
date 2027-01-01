import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';

import { enquiryFeedConfigured, getEnquiries } from '../../lib/enquiries';
import {
  enquiryWatch, isGrowthChannel, londonToday, parseGrowthLeadFilter, parseGrowthPanel,
  type Campaign, type GrowthReviewRecord, type Opportunity, type PipelineWatchRow, type SocialPost
} from '../../lib/growth';
import { isEnquiryId } from '../../lib/studio';
import { featureVisible } from '../../lib/rollout/flags';
import { Shell } from '../shell';
import { GrowthView } from './view';
import { GrowthRolloutPage, isGrowthRolloutView } from './rollout-page';

export const dynamic = 'force-dynamic';

export default async function Growth({ searchParams }: {
  searchParams: Promise<{
    notice?: string; view?: string; project?: string; month?: string; code?: string;
    leads?: string; lead?: string; campaign?: string; post?: string; panel?: string;
    enquiry?: string; channel?: string;
  }>;
}) {
  const params = await searchParams;
  if (isGrowthRolloutView(params.view)) {
    return <GrowthRolloutPage view={params.view} params={params} />;
  }
  const { db, owner, uid, aal } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const actor = { uid, role: 'owner' as const, enabled: true, aal: aal ?? null };
  const contentVisible = featureVisible('F27', actor, process.env);
  const resultsVisible = featureVisible('F28', actor, process.env);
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
  const feedConfigured = enquiryFeedConfigured();
  const errors = {
    opportunities: Boolean(opportunities.error),
    campaigns: Boolean(campaigns.error),
    social: Boolean(social.error),
    review: Boolean(review.error),
    pipeline: Boolean(pipeline.error),
    feed: !feedResult.ok
  };
  const watch = !errors.pipeline && !errors.feed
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
      feedConfigured={feedConfigured}
      errors={errors}
      filter={parseGrowthLeadFilter(params.leads)}
      channel={params.channel && isGrowthChannel(params.channel) ? params.channel : ''}
      open={{
        leadId: isEnquiryId(params.lead) ? params.lead : undefined,
        campaignId: isEnquiryId(params.campaign) ? params.campaign : undefined,
        postId: isEnquiryId(params.post) ? params.post : undefined,
        enquiryId: isEnquiryId(params.enquiry) ? params.enquiry : undefined,
        panel: parseGrowthPanel(params.panel)
      }}
      owner={owner}
      contentVisible={contentVisible}
      resultsVisible={resultsVisible}
    />
  </Shell>;
}
