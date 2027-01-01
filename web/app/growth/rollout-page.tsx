import { requireMember } from '../../lib/access';
import { featureVisible } from '../../lib/rollout/flags';
import { londonToday } from '../../lib/rollout/shared';
import { Shell } from '../shell';
import { loadAttributionData, loadContentData } from './rollout-data';
import { ContentView, ResultsView } from './rollout-views';

export type GrowthRolloutViewName = 'content' | 'results';

export function isGrowthRolloutView(value: unknown): value is GrowthRolloutViewName {
  return value === 'content' || value === 'results';
}

export async function GrowthRolloutPage({ view, params }: {
  view: GrowthRolloutViewName;
  params: { notice?: string; project?: string; month?: string; code?: string };
}) {
  const member = await requireMember();
  const actor = {
    uid: member.uid, role: member.owner ? 'owner' as const : 'staff' as const,
    enabled: true, aal: member.aal ?? null
  };
  const feature = view === 'content' ? 'F27' : 'F28';
  const visible = featureVisible(feature, actor, process.env);
  if (!visible) {
    return <Shell active="growth" owner={member.owner}>
      <section className="panel"><div className="empty">
        <h1>{view === 'content' ? 'Marketing pack and publishing review' : 'Campaign and referral attribution'}<span className="period" aria-hidden="true" /></h1>
        <p>This feature is not enabled.</p>
        <p className="muted">Set STUDIO_{feature}_MODE to pilot or live for an authorised member.</p>
      </div></section>
    </Shell>;
  }
  if (view === 'results' && !member.owner) {
    return <Shell active="growth" owner={member.owner}>
      <section className="panel"><div className="empty">
        <h1>Campaign and referral attribution<span className="period" aria-hidden="true" /></h1>
        <p>Only the owner can view attribution results.</p>
      </div></section>
    </Shell>;
  }
  const today = londonToday();
  if (view === 'content') {
    const data = await loadContentData(member.db, today, params.project);
    return <Shell active="growth" owner={member.owner}>
      <ContentView projects={data.projects} selectedProject={data.selectedProject}
        preview={data.unavailable ? null : data.preview} packs={data.packs} variants={data.variants}
        rightsVersion={data.rightsVersion} channels={data.channels} checklist={data.checklist}
        evidence={data.evidence} notice={params.notice} owner={member.owner}
        unavailable={data.unavailable} incomplete={data.incomplete} />
    </Shell>;
  }
  const month = /^\d{4}-\d{2}$/.test(params.month ?? '') ? params.month! : today.slice(0, 7);
  const data = await loadAttributionData(member.db, month, today);
  return <Shell active="growth" owner={member.owner}>
    <ResultsView month={month} result={data.result} campaigns={data.campaigns}
      notice={params.notice} code={params.code}
      unavailable={data.unavailable} incomplete={data.incomplete} />
  </Shell>;
}
