import { requireMember } from '../../lib/access';
import { featureVisible } from '../../lib/rollout/flags';
import { londonToday } from '../../lib/rollout/shared';
import { Shell } from '../shell';
import { loadOffersData, loadSupplyData } from './rollout-data';
import { OffersView, RisksView } from './rollout-views';

export type SourcingRolloutViewName = 'offers' | 'risks';

export function isSourcingRolloutView(value: unknown): value is SourcingRolloutViewName {
  return value === 'offers' || value === 'risks';
}

export async function SourcingRolloutPage({ view, params }: {
  view: SourcingRolloutViewName;
  params: { notice?: string; requirement?: string; item?: string };
}) {
  const member = await requireMember();
  const actor = {
    uid: member.uid, role: member.owner ? 'owner' as const : 'staff' as const,
    enabled: true, aal: member.aal ?? null
  };
  const feature = view === 'offers' ? 'F17' : 'F19';
  const visible = featureVisible(feature, actor, process.env);
  if (!visible) {
    return <Shell active="sourcing" owner={member.owner}>
      <section className="panel"><div className="empty">
        <h1>{view === 'offers' ? 'Supplier quotations and comparison' : 'Procurement watch and supplier chasers'}<span className="period" aria-hidden="true" /></h1>
        <p>This feature is not enabled.</p>
        <p className="muted">Set STUDIO_{feature}_MODE to pilot or live for an authorised member.</p>
      </div></section>
    </Shell>;
  }
  const today = londonToday();
  if (view === 'offers') {
    const data = await loadOffersData(member.db, today, params.requirement);
    return <Shell active="sourcing" owner={member.owner}>
      <OffersView projects={data.projects} items={data.items} offers={data.offers}
        requirement={data.requirement} comparison={data.comparison} notice={params.notice} owner={member.owner}
        unavailable={data.unavailable} incomplete={data.incomplete} />
    </Shell>;
  }
  const data = await loadSupplyData(member.db, today, params.item);
  return <Shell active="sourcing" owner={member.owner}>
    <RisksView items={data.items} selected={data.selected} assessment={data.assessment}
      notice={params.notice} owner={member.owner}
      unavailable={data.unavailable} incomplete={data.incomplete} />
  </Shell>;
}
