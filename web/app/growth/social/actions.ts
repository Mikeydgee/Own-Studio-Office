'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../../lib/access';
import { londonToday, shiftDate } from '../../../lib/growth';
import { collectSiteSnapshot } from '../../../lib/site-content';
import {
  buildSocialPlan, isCampaignAngle, isSocialStream, type CampaignAngleId, type SocialStreamId
} from '../../../lib/social-studio';
import { studioDate } from '../../../lib/studio';

const value = (form: FormData, key: string) => String(form.get(key) ?? '').trim();
const back = (notice: string) => `/growth/social?notice=${notice}#plan`;

export async function buildSocialCampaign(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');

  const today = londonToday();
  const goal = value(form, 'goal');
  const audience = value(form, 'audience');
  const notes = value(form, 'notes');
  const startOn = value(form, 'start_on');
  const angleText = value(form, 'angle');
  const weeks = Number(value(form, 'weeks'));
  const picked = form.getAll('channels').map(String);
  const channels = [...new Set(picked.filter(isSocialStream))] as SocialStreamId[];
  const start = studioDate(startOn);

  if (!goal || goal.length > 300 || audience.length > 200 || notes.length > 500 ||
      !start || startOn < today || startOn > shiftDate(today, 90) ||
      !Number.isInteger(weeks) || weeks < 2 || weeks > 6 ||
      picked.length > 3 || channels.length !== picked.length ||
      (angleText !== '' && !isCampaignAngle(angleText))) {
    redirect(back('invalid'));
  }

  const [site, projectRows] = await Promise.all([
    collectSiteSnapshot().catch(() => null),
    db.from('studio_projects').select('title,status')
      .in('status', ['completed', 'active'])
      .order('updated_at', { ascending: false }).limit(8)
  ]);
  const projects = (projectRows.data ?? [])
    .map((row) => typeof row.title === 'string' ? row.title.trim() : '')
    .filter(Boolean)
    .slice(0, 6);

  const plan = buildSocialPlan({
    goal,
    audience,
    notes,
    channels,
    angle: angleText ? angleText as CampaignAngleId : null,
    startOn,
    weeks,
    projects,
    site
  });

  const { data, error } = await db.rpc('studio_save_social_plan', {
    plan_title: plan.title,
    plan_goal: plan.goal,
    plan_audience: plan.audience,
    plan_angle: plan.angle,
    plan_channels: plan.streams.map((stream) => stream.id),
    plan_starts: plan.startsOn,
    plan_ends: plan.endsOn,
    plan_weeks: plan.weeks,
    plan_body: plan,
    plan_site: site ? {
      origin: site.origin,
      fetchedAt: site.fetchedAt,
      pages: site.pages.map((page) => ({
        path: page.path, title: page.title, description: page.description
      })),
      missing: site.missing
    } : null
  });
  const id = typeof data === 'string' ? data : null;
  if (error || !id) redirect(back('failed'));
  redirect(`/growth/social/${id}`);
}
