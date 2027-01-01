import Link from 'next/link';
import { ArrowRight, CircleAlert, FileText, Sparkles } from 'lucide-react';
import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { briefFocusStep, loadWeeklyBrief } from '../../lib/brief';
import { londonToday } from '../../lib/growth';
import { ownerNotificationConfigured } from '../../lib/owner-notifications';
import { featureVisible } from '../../lib/rollout/flags';
import { buildBrief, type BriefCard, type BriefContext, type BriefResult, type SourceHealth } from '../../lib/rollout/f07-brief';
import {
  reportWeek, type RecommendationInput, type WeeklyMetricInput
} from '../../lib/rollout/f23-commercial-report';
import { addDays, formatPence, weekStartMonday } from '../../lib/rollout/shared';
import { Shell } from '../shell';
import { briefEmailPreview } from './email-preview';
import { BriefView } from './view';
import { createRecommendationTask, dismissRecommendation, saveBriefSnapshot } from './actions';

export const dynamic = 'force-dynamic';

const rolloutNotices: Record<string, string> = {
  'snapshot-saved': 'Brief snapshot saved.',
  'snapshot-failed': 'The brief snapshot could not be saved. Refresh and try again.',
  'task-created': 'A task was created from the recommendation.',
  'task-exists': 'That recommendation already has a task.',
  'task-failed': 'The task could not be created. Refresh and try again.',
  dismissed: 'Recommendation dismissed.',
  'dismiss-failed': 'The recommendation could not be dismissed. Refresh and try again.',
  'f07-off': 'F07 daily executive brief is not enabled for this workspace.',
  'f23-off': 'F23 commercial decision report is not enabled for this workspace.'
};

type Db = Awaited<ReturnType<typeof import('../../lib/supabase').sessionClient>>;

function dateAtLondonNoon(date: string | null | undefined): string | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(`${date}T12:00:00Z`);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
}

async function loadRolloutBrief(db: Db, uid: string, aal: string | null | undefined): Promise<BriefResult> {
  const today = londonToday();
  const now = new Date().toISOString();
  const [outbox, followups, tasks, promises, opportunities, income, snags] = await Promise.all([
    db.from('studio_outbox').select('id,recipient,subject,status,failure_reason,delivery_status,approved_at,task_id')
      .in('status', ['attention', 'failed']).order('approved_at', { ascending: false }).limit(20),
    db.from('studio_followups').select('id,customer_name,reason,detail,due_on,status')
      .eq('status', 'open').lte('due_on', today).limit(20),
    db.from('studio_tasks').select('id,title,status,due_at')
      .in('status', ['review', 'failed']).limit(20),
    db.from('studio_client_promises').select('id,project_id,title,next_step,due_on,state')
      .eq('state', 'open').lte('due_on', today).limit(20),
    db.from('studio_opportunities').select('id,name,stage,value_pence,next_on,next_step')
      .in('stage', ['new', 'scoping', 'proposal']).lte('next_on', addDays(today, 7)).limit(20),
    db.from('studio_income').select('id,customer,reference,status,amount_pence,paid_pence,credit_pence,due_on,voided_at')
      .neq('status', 'paid').lte('due_on', today).is('voided_at', null).limit(20),
    db.from('studio_client_snags').select('id,project_id,area,description,due_on,closed_at')
      .is('closed_at', null).limit(20)
  ]);

  const cards: NonNullable<BriefContext['cards']> = [];
  for (const row of (outbox.data ?? []) as Array<{
    id: string; recipient: string | null; subject: string | null; status: string;
    failure_reason: string | null; delivery_status: string | null; approved_at: string | null;
  }>) {
    cards.push({
      kind: 'failed_delivery', subjectRef: `outbox:${row.id}`,
      title: `Delivery failed: ${row.subject || row.recipient || 'email'}`,
      evidenceRefs: [`outbox:${row.id}`], severity: 'critical', dueAt: row.approved_at,
      actionId: `outbox:${row.id}:review`, actionLabel: 'Review delivery', href: '/integrations', source: 'outbox'
    });
  }
  for (const row of (followups.data ?? []) as Array<{
    id: string; customer_name: string; reason: string; detail: string | null; due_on: string;
  }>) {
    cards.push({
      kind: 'overdue_promise', subjectRef: `followup:${row.id}`,
      title: `Follow up with ${row.customer_name || 'client'}`,
      evidenceRefs: [`followup:${row.id}`], severity: 'high', dueAt: dateAtLondonNoon(row.due_on),
      actionId: `followup:${row.id}:open`, actionLabel: 'Open follow-up', href: '/follow-ups#due', source: 'followups'
    });
  }
  for (const row of (tasks.data ?? []) as Array<{
    id: string; title: string; status: string; due_at: string | null;
  }>) {
    cards.push({
      kind: row.status === 'review' ? 'approval' : 'deadline', subjectRef: `task:${row.id}`,
      title: `${row.status === 'review' ? 'Review' : 'Failed task'}: ${row.title}`,
      evidenceRefs: [`task:${row.id}`], severity: row.status === 'failed' ? 'high' : 'medium',
      dueAt: row.due_at, actionId: `task:${row.id}:review`, actionLabel: 'Review task',
      href: `/?task=${row.id}#review`, source: 'tasks'
    });
  }
  for (const row of (promises.data ?? []) as Array<{
    id: string; project_id: string; title: string; next_step: string | null; due_on: string | null;
  }>) {
    cards.push({
      kind: 'overdue_promise', subjectRef: `promise:${row.id}`,
      title: `Promise due: ${row.title}`,
      evidenceRefs: [`promise:${row.id}`], severity: 'high', dueAt: dateAtLondonNoon(row.due_on),
      actionId: `promise:${row.id}:open`, actionLabel: 'Open promise',
      href: `/projects/${row.project_id}/promises`, source: 'projects'
    });
  }
  for (const row of (opportunities.data ?? []) as Array<{
    id: string; name: string; stage: string; value_pence: number | null; next_on: string | null;
  }>) {
    cards.push({
      kind: 'opportunity', subjectRef: `opportunity:${row.id}`,
      title: `Next step: ${row.name}`,
      evidenceRefs: [`opportunity:${row.id}`], severity: 'medium', dueAt: dateAtLondonNoon(row.next_on),
      amountPence: row.value_pence, actionId: `opportunity:${row.id}:open`, actionLabel: 'Open lead',
      href: '/growth#pipeline', source: 'growth'
    });
  }
  for (const row of (income.data ?? []) as Array<{
    id: string; customer: string; reference: string | null; amount_pence: number | null;
    paid_pence: number | null; credit_pence: number | null; due_on: string | null;
  }>) {
    const balance = (row.amount_pence ?? 0) - (row.paid_pence ?? 0) - (row.credit_pence ?? 0);
    if (balance <= 0) continue;
    cards.push({
      kind: 'money_at_risk', subjectRef: `income:${row.id}`,
      title: `Overdue invoice: ${row.customer}${row.reference ? ` (${row.reference})` : ''}`,
      evidenceRefs: [`income:${row.id}`], severity: 'high', dueAt: dateAtLondonNoon(row.due_on),
      amountPence: balance, actionId: `income:${row.id}:review`, actionLabel: 'Review invoice',
      href: '/finance?view=income', source: 'finance'
    });
  }
  for (const row of (snags.data ?? []) as Array<{
    id: string; project_id: string; area: string; description: string | null; due_on: string | null;
  }>) {
    cards.push({
      kind: 'blocked_work', subjectRef: `snag:${row.id}`,
      title: `Open snag: ${row.area}`,
      evidenceRefs: [`snag:${row.id}`], severity: 'high', dueAt: dateAtLondonNoon(row.due_on),
      actionId: `snag:${row.id}:open`, actionLabel: 'Open project',
      href: `/projects/${row.project_id}`, source: 'projects'
    });
  }

  const sources: SourceHealth[] = [
    { source: 'outbox', status: outbox.error ? 'unavailable' : 'ok', checkedAt: now },
    { source: 'followups', status: followups.error ? 'unavailable' : 'ok', checkedAt: now },
    { source: 'tasks', status: tasks.error ? 'unavailable' : 'ok', checkedAt: now },
    { source: 'promises', status: promises.error ? 'unavailable' : 'ok', checkedAt: now },
    { source: 'growth', status: opportunities.error ? 'unavailable' : 'ok', checkedAt: now },
    { source: 'finance', status: income.error ? 'unavailable' : 'ok', checkedAt: now },
    { source: 'projects', status: snags.error ? 'unavailable' : 'ok', checkedAt: now }
  ];

  return buildBrief(today, { uid, role: 'owner', owner: true, enabled: true, aal }, now, { cards, sources, now });
}

async function loadRolloutReport(db: Db) {
  const today = londonToday();
  const currentWeek = addDays(weekStartMonday(today), -7);
  const previousWeek = addDays(currentWeek, -7);
  const trailingStarts = [4, 3, 2, 1].map((weeksBack) => addDays(currentWeek, -7 * weeksBack));
  const weeks = [currentWeek, previousWeek, ...trailingStarts];
  const now = new Date().toISOString();

  const [metricResult, recResult] = await Promise.all([
    db.from('studio_weekly_metric')
      .select('week_start,key,cohort,numerator,denominator,completeness,source_hash,value_pence,period_start,period_end,definition,source_refs')
      .in('week_start', weeks).limit(500),
    db.from('studio_recommendation')
      .select('id,metric_ref,reason_code,title,action_text,status,task_ref,review_on,evidence')
      .limit(100)
  ]);

  const rows = (metricResult.data ?? []) as Array<{
    week_start: string; key: string; cohort: string | null; numerator: number | null;
    denominator: number | null; completeness: 'complete' | 'partial' | 'missing';
    source_hash: string | null; value_pence: number | null; period_start: string | null;
    period_end: string | null; definition: string | null; source_refs: unknown;
  }>;
  const mapWeek = (week: string): WeeklyMetricInput[] => rows.filter((row) => row.week_start === week).map((row) => ({
    key: row.key,
    value: row.value_pence !== null ? Number(row.value_pence)
      : (row.numerator !== null && row.denominator !== null && Number(row.denominator) !== 0
        ? Number(row.numerator) / Number(row.denominator) : null),
    numerator: row.numerator !== null ? Number(row.numerator) : null,
    denominator: row.denominator !== null ? Number(row.denominator) : null,
    completeness: row.completeness,
    periodStart: row.period_start ?? undefined,
    periodEnd: row.period_end ?? undefined,
    definition: row.definition ?? undefined,
    cohort: row.cohort ?? undefined,
    sourceRefs: Array.isArray(row.source_refs) ? row.source_refs.filter((ref): ref is string => typeof ref === 'string') : [],
    sourceHash: row.source_hash ?? undefined
  }));

  const current = mapWeek(currentWeek);
  const previous = mapWeek(previousWeek);
  const trailingFour = trailingStarts.map(mapWeek);
  const currentByKey = new Map(current.map((metric) => [metric.key, metric]));
  const metricValue = (key: string): number | null => {
    const row = currentByKey.get(key);
    if (!row || row.completeness === 'missing') return null;
    if (row.numerator !== null && row.numerator !== undefined && row.denominator) {
      return Number(row.numerator) / Number(row.denominator);
    }
    return typeof row.value === 'number' && Number.isFinite(row.value) ? row.value : null;
  };

  const recommendations: RecommendationInput[] = [];
  const overdueReplies = metricValue('overdue_replies');
  if (overdueReplies !== null && overdueReplies > 0) {
    recommendations.push({
      metricKey: 'overdue_replies', reasonCode: 'overdue_replies', title: 'Clear overdue replies',
      action: `${overdueReplies} enquiries are past their first-response deadline. Reply or record contact today.`,
      deadline: addDays(today, 1), evidenceRefs: ['studio_response_obligation'],
      uncertainty: 'Based on recorded response deadlines.'
    });
  }
  const overdueInvoices = metricValue('overdue_invoices');
  if (overdueInvoices !== null && overdueInvoices > 0) {
    recommendations.push({
      metricKey: 'overdue_invoices', reasonCode: 'overdue_invoices', title: 'Review overdue invoices',
      action: `${overdueInvoices} invoices are past due. Check the collections view and record the next step.`,
      deadline: today, evidenceRefs: ['studio_income'], uncertainty: 'Based on recorded invoice balances.'
    });
  }
  const reserveBreaches = metricValue('reserve_breaches');
  if (reserveBreaches !== null && reserveBreaches > 0) {
    recommendations.push({
      metricKey: 'reserve_breaches', reasonCode: 'reserve_breaches', title: 'Review cash reserve breach',
      action: 'The cash forecast is below the owner reserve. Review the 13-week forecast and upcoming payments.',
      deadline: today, evidenceRefs: ['studio_forecast_run'], uncertainty: 'Based on the latest cash forecast.'
    });
  }
  const marginRisks = metricValue('margin_risks');
  if (marginRisks !== null && marginRisks > 0) {
    recommendations.push({
      metricKey: 'margin_risks', reasonCode: 'margin_risks', title: 'Review margin risks',
      action: `${marginRisks} projects are below the margin floor or down five points. Review scope and cost drivers.`,
      deadline: addDays(today, 2), evidenceRefs: ['studio_margin_snapshot'], uncertainty: 'Based on recorded cost and fee inputs.'
    });
  }
  const capacityGaps = metricValue('capacity_gaps');
  if (capacityGaps !== null && capacityGaps > 0) {
    recommendations.push({
      metricKey: 'capacity_gaps', reasonCode: 'capacity_gaps', title: 'Plan capacity gap',
      action: 'Committed work has no feasible capacity in the next 13 weeks. Review the capacity plan.',
      deadline: addDays(today, 3), evidenceRefs: ['studio_allocation'], uncertainty: 'Based on current effort and availability.'
    });
  }

  const existingActions = ((recResult.data ?? []) as Array<{
    id: string; reason_code: string; status: string; task_ref: string | null;
    review_on: string | null; evidence: unknown;
  }>).map((row) => {
    const evidence = row.evidence && typeof row.evidence === 'object' && !Array.isArray(row.evidence)
      ? row.evidence as Record<string, unknown> : {};
    return {
      metricKey: typeof evidence.metricKey === 'string' ? evidence.metricKey : 'leads',
      reasonCode: row.reason_code,
      status: row.status,
      taskRef: row.task_ref,
      reviewOn: row.review_on,
      dismissReason: typeof evidence.dismissReason === 'string' ? evidence.dismissReason : null
    };
  });

  const financeAvailable = !metricResult.error;
  return reportWeek(currentWeek, now, 'v1', {
    owner: true,
    current,
    previous,
    trailingFour,
    recommendations,
    existingActions,
    financeFeedAvailable: financeAvailable,
    ledgerAvailable: financeAvailable,
    sourceHealth: {
      finance: { available: financeAvailable, error: metricResult.error?.message, lastCheckedAt: now }
    },
    now
  });
}

function BriefCardItem({ card }: { card: BriefCard }) {
  return <li className="brief-list-item">
    <div className="brief-list-main">
      <Link href={card.href}><strong>{card.title}</strong></Link>
      <small>{card.kind.replaceAll('_', ' ')} · {card.severity}{card.dueAt ? ` · due ${card.dueAt.slice(0, 10)}` : ''}</small>
      <span>{card.actionLabel}</span>
    </div>
    {card.amountPence !== null && card.amountPence !== undefined && <span className="brief-value">{formatPence(card.amountPence)}</span>}
  </li>;
}

export default async function BriefPage({ searchParams }: {
  searchParams: Promise<{ notice?: string; open?: string }>;
}) {
  const { db, owner, uid, aal } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const { notice, open } = await searchParams;
  const brief = await loadWeeklyBrief(db, londonToday());
  const actor = { uid, role: 'owner' as const, owner: true, enabled: true, aal };
  const f07 = featureVisible('F07', actor, process.env);
  const f23 = featureVisible('F23', actor, process.env);

  const [rolloutBrief, rolloutReport, snapshotResult] = await Promise.all([
    f07 ? loadRolloutBrief(db, uid, aal) : Promise.resolve(null),
    f23 ? loadRolloutReport(db) : Promise.resolve(null),
    f07 ? db.from('studio_brief_snapshot')
      .select('id,local_day,generated_at,summary,revision')
      .order('generated_at', { ascending: false }).limit(1).maybeSingle()
      : Promise.resolve({ data: null, error: null })
  ]);
  const snapshot = snapshotResult?.data as { local_day: string; revision: number } | null | undefined;
  const rolloutNotice = notice && Object.hasOwn(rolloutNotices, notice) ? rolloutNotices[notice] : null;

  return <Shell active="brief" owner>
    <BriefView brief={brief} focusStep={briefFocusStep(brief)} notice={notice} emailReady={ownerNotificationConfigured()}
      emailPreview={briefEmailPreview(brief)} openItem={open} />

    {rolloutNotice && <p className="notice" role={notice?.endsWith('failed') || notice?.endsWith('off') ? 'alert' : 'status'}>{rolloutNotice}</p>}

    <section className="panel" aria-labelledby="rollout-brief-title">
      <div className="panel-heading">
        <div><p className="eyebrow"><Sparkles size={13} aria-hidden /> F07 · Daily executive brief</p>
          <h2 id="rollout-brief-title">Ranked decisions</h2></div>
        <span className="status">{rolloutBrief ? `${rolloutBrief.total} cards` : 'Not enabled'}</span>
      </div>
      <div className="project-card-body">
        {!f07 && <p>F07 daily executive brief is not enabled for this workspace.</p>}
        {f07 && rolloutBrief && <>
          {rolloutBrief.incomplete && <p className="notice" role="alert">
            <CircleAlert size={14} aria-hidden /> Some feeds are unavailable or stale. This is not an all clear.
          </p>}
          <p>{rolloutBrief.narration}</p>
          {rolloutBrief.topFive.length > 0
            ? <ul className="brief-list">{rolloutBrief.topFive.map((card) => <BriefCardItem key={card.id} card={card} />)}</ul>
            : <p className="brief-quiet">No cards on the verified feeds right now.</p>}
          {rolloutBrief.all.length > 0 && <details>
            <summary>More cards ({rolloutBrief.all.length})</summary>
            <ul className="brief-list">{rolloutBrief.all.map((card) => <BriefCardItem key={card.id} card={card} />)}</ul>
          </details>}
          <h3>Source health</h3>
          <ul>{rolloutBrief.sourceHealth.map((source) => <li key={source.source}>
            {source.source}: {source.status}{source.reason ? ` — ${source.reason}` : ''}
          </li>)}</ul>
          <form action={saveBriefSnapshot}>
            <input type="hidden" name="localDay" value={rolloutBrief.localDay} />
            <input type="hidden" name="summary" value={rolloutBrief.summary} />
            <input type="hidden" name="cardRefs" value={JSON.stringify(rolloutBrief.cards.map((card) => ({
              id: card.id, kind: card.kind, subjectRef: card.subjectRef, title: card.title,
              severity: card.severity, dueAt: card.dueAt, actionId: card.actionId, evidenceRefs: card.evidenceRefs
            })))} />
            <input type="hidden" name="sourceStatus" value={JSON.stringify(Object.fromEntries(
              rolloutBrief.sourceHealth.map((source) => [source.source, source.status])
            ))} />
            <button className="button secondary" type="submit"><FileText size={15} aria-hidden /> Save brief snapshot</button>
          </form>
          {snapshot && <p className="muted">Last saved snapshot: {snapshot.local_day} (revision {snapshot.revision}).</p>}
        </>}
        {f07 && !rolloutBrief && <p>The daily brief could not be built. Refresh to try again.</p>}
      </div>
    </section>

    <section className="panel" aria-labelledby="rollout-report-title">
      <div className="panel-heading">
        <div><p className="eyebrow">F23 · Commercial decision report</p>
          <h2 id="rollout-report-title">Last complete London week</h2></div>
        <span className="status">{rolloutReport?.period ? `${rolloutReport.period.start} to ${rolloutReport.period.end}` : 'Not enabled'}</span>
      </div>
      <div className="project-card-body">
        {!f23 && <p>F23 commercial decision report is not enabled for this workspace.</p>}
        {f23 && rolloutReport && <>
          {rolloutReport.incomplete && <p className="notice" role="alert">
            Some metrics are missing or incomplete. Affected recommendations are suppressed.
          </p>}
          <p>{rolloutReport.summary}</p>
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead><tr><th>Metric</th><th>This week</th><th>Prior week</th><th>Trailing average</th><th>Completeness</th></tr></thead>
              <tbody>{rolloutReport.metrics.map((metric) => <tr key={metric.key}>
                <td>{metric.key.replaceAll('_', ' ')}</td>
                <td>{metric.display}</td>
                <td>{metric.previous === null ? '—' : metric.previous}</td>
                <td>{metric.trailingAverage === null ? '—' : Math.round(metric.trailingAverage * 100) / 100}</td>
                <td>{metric.completeness}{metric.missingReason ? ` (${metric.missingReason})` : ''}</td>
              </tr>)}</tbody>
            </table>
          </div>
          <h3>Recommendations</h3>
          {rolloutReport.recommendations.length > 0
            ? <ol>{rolloutReport.recommendations.map((recommendation) => <li key={recommendation.id}>
              <strong>{recommendation.title}</strong>
              <p>{recommendation.action}</p>
              <small>
                {recommendation.deadline ? `Deadline ${recommendation.deadline}. ` : ''}
                {recommendation.exposurePence !== null ? `Exposure ${formatPence(recommendation.exposurePence)}. ` : ''}
                {recommendation.uncertainty ?? ''} Status: {recommendation.status}.
              </small>
              <div className="brief-hero-actions">
                <form action={createRecommendationTask}>
                  <input type="hidden" name="recommendationId" value={recommendation.id} />
                  <input type="hidden" name="title" value={recommendation.title} />
                  <input type="hidden" name="actionText" value={recommendation.action} />
                  <input type="hidden" name="metricKey" value={recommendation.metricKey} />
                  <button className="button secondary" type="submit">Create task <ArrowRight size={13} aria-hidden /></button>
                </form>
                {/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(recommendation.id) && <form action={dismissRecommendation}>
                  <input type="hidden" name="recommendationId" value={recommendation.id} />
                  <label>Reason<input name="reason" required maxLength={300} /></label>
                  <label>Review date<input name="reviewOn" type="date" /></label>
                  <button className="button secondary" type="submit">Dismiss</button>
                </form>}
              </div>
            </li>)}</ol>
            : <p className="brief-quiet">No ranked recommendations from complete metrics.</p>}
        </>}
        {f23 && !rolloutReport && <p>The weekly report could not be built. Refresh to try again.</p>}
      </div>
    </section>
  </Shell>;
}
