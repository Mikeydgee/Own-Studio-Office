import { requireMember } from '../../lib/access';
import { featureVisible } from '../../lib/rollout/flags';
import { forecastMargin } from '../../lib/rollout/f15-margin';
import { forecastCash, type CashScenario } from '../../lib/rollout/f21-cash';
import { reconcileMonth } from '../../lib/rollout/f24-reconciliation';
import { londonToday } from '../../lib/rollout/shared';
import { Shell } from '../shell';
import { loadCashData, loadCollectionsData, loadMarginContext, loadReconcileContext } from './rollout-data';
import { CloseView, CollectionsView, ForecastView, MarginView } from './rollout-views';

export type FinanceRolloutViewName = 'margin' | 'forecast' | 'collections' | 'close';

export function isFinanceRolloutView(value: unknown): value is FinanceRolloutViewName {
  return value === 'margin' || value === 'forecast' || value === 'collections' || value === 'close';
}

const titles: Record<FinanceRolloutViewName, string> = {
  margin: 'Forecast project profitability',
  forecast: 'Thirteen-week cash forecast',
  collections: 'Payment follow-up and disputes',
  close: 'Reconciliation and month-end exceptions'
};

const features: Record<FinanceRolloutViewName, 'F15' | 'F21' | 'F22' | 'F24'> = {
  margin: 'F15', forecast: 'F21', collections: 'F22', close: 'F24'
};

export async function FinanceRolloutPage({ view, params }: {
  view: FinanceRolloutViewName;
  params: { notice?: string; project?: string; period?: string; cutoff?: string };
}) {
  const member = await requireMember();
  const actor = {
    uid: member.uid, role: member.owner ? 'owner' as const : 'staff' as const,
    enabled: true, aal: member.aal ?? null
  };
  const visible = featureVisible(features[view], actor, process.env);
  if (!visible) {
    return <Shell active="finance" owner={member.owner}>
      <section className="panel"><div className="empty">
        <h1>{titles[view]}<span className="period" aria-hidden="true" /></h1>
        <p>This feature is not enabled.</p>
        <p className="muted">Set STUDIO_{features[view]}_MODE to pilot or live for an authorised member.</p>
      </div></section>
    </Shell>;
  }
  if (!member.owner) {
    return <Shell active="finance" owner={member.owner}>
      <section className="panel"><div className="empty">
        <h1>{titles[view]}<span className="period" aria-hidden="true" /></h1>
        <p>Only the owner can view this finance view.</p>
      </div></section>
    </Shell>;
  }
  const today = londonToday();
  const db = member.db;

  if (view === 'margin') {
    const [projectsResult, snapshotsResult] = await Promise.all([
      db.from('studio_projects').select('id,title').order('title').limit(300),
      db.from('studio_margin_snapshot').select('*').order('as_of', { ascending: false }).limit(50)
    ]);
    const projects = (projectsResult.data ?? []) as { id: string; title: string }[];
    const selected = params.project && projects.some((project) => project.id === params.project)
      ? params.project : projects[0]?.id;
    let result: ReturnType<typeof forecastMargin> | null = null;
    let feeVat: { grossPence: number; vatPence: number; netPence: number; bases: string[] } | null = null;
    let variationCount = 0;
    let unavailable = Boolean(projectsResult.error || snapshotsResult.error);
    let incomplete = unavailable || projects.length >= 300 || (snapshotsResult.data?.length ?? 0) >= 50;
    if (selected) {
      const loaded = await loadMarginContext(db, selected, today);
      unavailable = unavailable || loaded.unavailable;
      incomplete = incomplete || loaded.incomplete;
      feeVat = loaded.feeVat;
      variationCount = loaded.variationCount;
      if (!loaded.unavailable) result = forecastMargin(selected, today, loaded.context);
    }
    return <Shell active="finance" owner={member.owner}>
      <MarginView projects={projects} snapshots={snapshotsResult.data ?? []} selectedProject={selected}
        result={result} feeVat={feeVat} variationCount={variationCount}
        today={today} notice={params.notice} unavailable={unavailable} incomplete={incomplete} />
    </Shell>;
  }

  if (view === 'forecast') {
    const [data, runsResult] = await Promise.all([
      loadCashData(db),
      db.from('studio_forecast_run').select('*').order('created_at', { ascending: false }).limit(20)
    ]);
    let forecasts: Record<CashScenario, ReturnType<typeof forecastCash>> | null = null;
    if (data.anchor && !data.unavailable) {
      forecasts = {
        base: forecastCash(data.anchor.id, today, 'base', data.context),
        delayed_receipt: forecastCash(data.anchor.id, today, 'delayed_receipt', data.context),
        pipeline: forecastCash(data.anchor.id, today, 'pipeline', data.context)
      };
    }
    const unavailable = data.unavailable || Boolean(runsResult.error);
    const incomplete = unavailable || data.incomplete || (runsResult.data?.length ?? 0) >= 20;
    return <Shell active="finance" owner={member.owner}>
      <ForecastView anchors={data.anchors} schedules={data.schedules} runs={runsResult.data ?? []}
        forecasts={unavailable ? null : forecasts} today={today} notice={params.notice}
        unavailable={unavailable} incomplete={incomplete} />
    </Shell>;
  }

  if (view === 'collections') {
    const data = await loadCollectionsData(db, today);
    return <Shell active="finance" owner={member.owner}>
      <CollectionsView cases={data.cases} invoices={data.invoices} today={today} notice={params.notice}
        unavailable={data.unavailable} incomplete={data.incomplete} />
    </Shell>;
  }

  const period = /^\d{4}-\d{2}$/.test(params.period ?? '') ? params.period! : today.slice(0, 7);
  const cutoff = /^\d{4}-\d{2}-\d{2}$/.test(params.cutoff ?? '') ? params.cutoff! : today;
  const [loaded, runsResult, exceptionsResult] = await Promise.all([
    loadReconcileContext(db, period, cutoff),
    db.from('studio_reconciliation_run').select('*').order('created_at', { ascending: false }).limit(20),
    db.from('studio_finance_exception').select('*').order('updated_at', { ascending: false }).limit(100)
  ]);
  const result = loaded.unavailable ? null : reconcileMonth(period, cutoff, loaded.context);
  const unavailable = loaded.unavailable || Boolean(runsResult.error || exceptionsResult.error);
  const incomplete = loaded.incomplete || unavailable
    || (runsResult.data?.length ?? 0) >= 20 || (exceptionsResult.data?.length ?? 0) >= 100;
  return <Shell active="finance" owner={member.owner}>
    <CloseView period={period} cutoff={cutoff} result={result} runs={runsResult.data ?? []}
      exceptions={exceptionsResult.data ?? []} notice={params.notice}
      unavailable={unavailable} incomplete={incomplete} />
  </Shell>;
}
