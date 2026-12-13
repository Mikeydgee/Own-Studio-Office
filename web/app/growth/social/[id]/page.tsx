import { notFound, redirect } from 'next/navigation';
import { requireMember } from '../../../../lib/access';
import type { SocialPlan } from '../../../../lib/social-studio';
import { Shell } from '../../../shell';
import { SocialPlanView, type StoredSocialPlan } from './plan-view';

export const dynamic = 'force-dynamic';

export default async function SocialPlanPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) notFound();

  const { data, error } = await db.from('studio_social_plans')
    .select('id,title,goal,audience,angle,channels,starts_on,ends_on,weeks,post_count,plan,created_at')
    .eq('id', id).maybeSingle();
  if (error || !data) notFound();

  const plan = data.plan as SocialPlan | null;
  if (!plan || !Array.isArray(plan.posts) || !Array.isArray(plan.streams)) notFound();

  return <Shell active="growth" owner>
    <SocialPlanView record={data as unknown as StoredSocialPlan} />
  </Shell>;
}
