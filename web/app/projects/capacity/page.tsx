import Link from 'next/link';
import { requireMember } from '../../../lib/access';
import { SectionTabs } from '../../daybook/SectionTabs';
import { featureVisible } from '../../../lib/rollout/flags';
import {
  planCapacity, type Allocation, type CapacityBlock, type CapacityRule, type EffortVersion
} from '../../../lib/rollout/f18-capacity';
import { isIsoDate, londonToday, weekStartMonday } from '../../../lib/rollout/shared';
import { Shell } from '../../shell';
import { saveCapacityBlock, saveCapacityRule } from './actions';

export const dynamic = 'force-dynamic';

const notices: Record<string, { text: string; error?: boolean }> = {
  rule: { text: 'Capacity rule saved.' },
  block: { text: 'Capacity block saved.' },
  denied: { text: 'Only John can change capacity rules or blocks.', error: true },
  disabled: { text: 'F18 is not enabled for this user.', error: true },
  invalid: { text: 'Check the member, dates and minutes.', error: true },
  failed: { text: 'The capacity record could not be saved.', error: true }
};

const hours = (minutes: number) => `${(minutes / 60).toFixed(1)}h`;

export default async function CapacityPage({ searchParams }: {
  searchParams: Promise<{ notice?: string; week?: string; scenario?: string }>;
}) {
  const { db, owner, uid, aal } = await requireMember();
  const params = await searchParams;
  const actor = { uid, role: owner ? 'owner' : 'staff', owner, enabled: true, aal };
  if (!featureVisible('F18', actor, process.env)) {
    return <Shell active="projects" owner={owner}>
      <header className="page-heading"><div><h1>Capacity and start dates<span className="period" aria-hidden="true" /></h1>
        <p>F18 is not enabled for this user.</p></div></header>
      <SectionTabs section="projects" active="capacity" owner={owner} />
    </Shell>;
  }
  const windowStart = params.week && isIsoDate(params.week) ? weekStartMonday(params.week) : weekStartMonday(londonToday());
  const scenario = params.scenario === 'what-if' ? 'what-if' : 'confirmed';
  const [rulesResult, blocksResult, allocationsResult, plansResult] = await Promise.all([
    db.from('studio_capacity_rule').select('*').order('member_id').order('weekday').limit(300),
    db.from('studio_capacity_block').select('*').order('starts_at').limit(500),
    db.from('studio_allocation').select('*').order('day').limit(500),
    db.from('studio_effort_plan').select('*').order('project_id').limit(300)
  ]);
  const ruleRows = (rulesResult.data ?? []) as Record<string, unknown>[];
  const blockRows = (blocksResult.data ?? []) as Record<string, unknown>[];
  const allocationRows = (allocationsResult.data ?? []) as Record<string, unknown>[];
  const planRows = (plansResult.data ?? []) as Record<string, unknown>[];
  const rules: CapacityRule[] = ruleRows.map((row) => ({
    id: String(row.id), memberId: String(row.member_id), weekday: Number(row.weekday),
    startMinute: Number(row.start_minute), endMinute: Number(row.end_minute),
    skills: Array.isArray(row.skills) ? row.skills as string[] : [],
    reserveBps: Number(row.reserve_bps ?? 0),
    weeklyMinutes: row.weekly_minutes === null || row.weekly_minutes === undefined ? null : Number(row.weekly_minutes),
    workingDays: Array.isArray(row.working_days) ? row.working_days as number[] : [1, 2, 3, 4, 5],
    leaveMinutes: Number(row.leave_minutes ?? 0), travelMinutes: Number(row.travel_minutes ?? 0),
    adminMinutes: Number(row.admin_minutes ?? 0), contingencyMinutes: Number(row.contingency_minutes ?? 0),
    effectiveFrom: row.effective_from ? String(row.effective_from) : null,
    effectiveTo: row.effective_to ? String(row.effective_to) : null
  }));
  const blocks: CapacityBlock[] = blockRows.map((row) => ({
    id: String(row.id), origin: String(row.origin), externalId: row.external_id ? String(row.external_id) : null,
    memberId: String(row.member_id), startsAt: String(row.starts_at), endsAt: String(row.ends_at),
    projectRef: row.project_ref ? String(row.project_ref) : null, title: row.title ? String(row.title) : null
  }));
  const allocations: Allocation[] = allocationRows.map((row) => ({
    id: String(row.id), scenarioId: String(row.scenario_id), effortRef: String(row.effort_ref),
    memberId: String(row.member_id), day: String(row.day),
    startsAt: row.starts_at ? String(row.starts_at) : null, endsAt: row.ends_at ? String(row.ends_at) : null,
    minutes: Number(row.minutes ?? 0), projectId: row.project_id ? String(row.project_id) : null,
    stage: row.stage ? String(row.stage) : null, state: String(row.state ?? 'planned'),
    expiresAt: row.expires_at ? String(row.expires_at) : null
  }));
  const efforts: EffortVersion[] = planRows.map((row) => ({
    id: String(row.id), ref: String(row.id), projectId: String(row.project_id),
    stage: String(row.stage), role: row.role ? String(row.role) : null,
    minutes: Number(row.remaining_minutes ?? 0)
  }));
  const latestBlock = blockRows.reduce((latest, row) => {
    const stamp = String(row.updated_at ?? row.created_at ?? '');
    return stamp > latest ? stamp : latest;
  }, '');
  const plan = planCapacity(windowStart, efforts, scenario, {
    rules, blocks, allocations, now: new Date().toISOString(),
    calendarFreshness: { checkedAt: latestBlock || null, maxAgeMinutes: 60 }
  });
  const message = params.notice ? notices[params.notice] : undefined;
  const memberIds = plan.ok ? plan.members : [];
  const memberSummary = memberIds.map((memberId) => {
    const slots = plan.ok ? plan.slots.filter((slot) => slot.memberId === memberId) : [];
    return {
      memberId,
      working: slots.reduce((sum, slot) => sum + slot.workingMinutes, 0),
      blocked: slots.reduce((sum, slot) => sum + slot.blockedMinutes, 0),
      reserved: slots.reduce((sum, slot) => sum + slot.reservedMinutes, 0),
      committed: slots.reduce((sum, slot) => sum + slot.committedMinutes, 0),
      free: slots.reduce((sum, slot) => sum + slot.freeMinutes, 0)
    };
  });

  return <Shell active="projects" owner={owner}>
    <header className="page-heading"><div>
      <Link className="text-link" href="/projects">Back to projects</Link>
      <p className="eyebrow">Delivery and capacity</p>
      <h1>Capacity and start dates<span className="period" aria-hidden="true" /></h1>
      <p>13 London weeks from {windowStart}. Existing client appointments are never moved automatically.</p>
    </div></header>
    <SectionTabs section="projects" active="capacity" owner={owner} />
    {message && <p className={message.error ? 'notice' : 'security-notice'} role={message.error ? 'alert' : 'status'}>{message.text}</p>}
    {rulesResult.error || blocksResult.error || allocationsResult.error ? <p role="alert" className="notice">Capacity records are unavailable. Apply the rollout migration and refresh.</p> : null}
    <section className="panel">
      <div className="panel-heading"><h2>13-week outlook</h2>
        <span className="status">{plan.ok ? (plan.provisional ? 'Provisional — calendar stale' : 'Calendar fresh') : 'Unavailable'}</span></div>
      {plan.ok ? <>
        <p>Working {hours(plan.totals.workingMinutes)} · blocked {hours(plan.totals.blockedMinutes)} · reserved {hours(plan.totals.reservedMinutes)} · committed {hours(plan.totals.committedMinutes)} · free {hours(plan.totals.freeMinutes)}.</p>
        <p className="muted">Earliest free start {plan.earliestStart ?? 'none in horizon'} · unfinished beyond horizon {hours(plan.totals.unfinishedMinutes)} · {plan.overloads.length} overload(s).</p>
        {plan.provisional && <p className="notice">Calendar evidence is stale or missing. Treat these dates as provisional and use manual booking.</p>}
        {memberSummary.length === 0 ? <p className="empty">No capacity rules or blocks are recorded.</p>
          : <ul className="enquiry-list">{memberSummary.map((member) => <li key={member.memberId}>
            <div className="enquiry-row">
              <div><small>Member</small><strong>{member.memberId === uid ? 'You' : member.memberId.slice(0, 8)}</strong></div>
              <div><small>Working / blocked</small><strong>{hours(member.working)} / {hours(member.blocked)}</strong></div>
              <div><small>Reserved / committed</small><strong>{hours(member.reserved)} / {hours(member.committed)}</strong></div>
              <div><small>Free</small><strong>{hours(member.free)}</strong></div>
            </div>
          </li>)}</ul>}
        {plan.overloads.length > 0 && <details className="project-source"><summary>Overloads and conflicts</summary>
          <ul className="enquiry-list">{plan.overloads.map((overload, index) => <li key={`${overload.reason}-${index}`}>
            <div className="enquiry-row">
              <div><small>{overload.reason}</small><strong>{overload.memberId ? overload.memberId.slice(0, 8) : 'Unassigned'}</strong></div>
              <div><small>Day</small><strong>{overload.day ?? '—'}</strong></div>
              <div><small>Over</small><strong>{hours(overload.overMinutes)}</strong></div>
              <div><small>Effort</small><strong>{overload.effortRef ?? '—'}</strong></div>
            </div>
          </li>)}</ul>
        </details>}
      </> : <p role="alert">Capacity could not be planned: {plan.code}.</p>}
    </section>
    <section className="panel">
      <div className="panel-heading"><h2>Rules and blocks</h2><span className="status">{rules.length} rules · {blocks.length} blocks</span></div>
      {rules.length > 0 && <details className="project-source"><summary>Weekly availability rules</summary>
        <ul className="enquiry-list">{ruleRows.map((row) => <li key={String(row.id)}>
          <div className="enquiry-row">
            <div><small>Member</small><strong>{String(row.member_id).slice(0, 8)}</strong></div>
            <div><small>Weekday / window</small><strong>{String(row.weekday)} · {String(row.start_minute)}–{String(row.end_minute)} min</strong></div>
            <div><small>Reserve</small><strong>{String(row.reserve_bps)} bps</strong></div>
            <div><small>Skills</small><strong>{Array.isArray(row.skills) && row.skills.length ? (row.skills as string[]).join(', ') : '—'}</strong></div>
          </div>
        </li>)}</ul>
      </details>}
      {blocks.length > 0 && <details className="project-source"><summary>Calendar, leave and manual blocks</summary>
        <ul className="enquiry-list">{blockRows.slice(0, 50).map((row) => <li key={String(row.id)}>
          <div className="enquiry-row">
            <div><small>{String(row.origin)}</small><strong>{String(row.title ?? 'Blocked time')}</strong></div>
            <div><small>Member</small><strong>{String(row.member_id).slice(0, 8)}</strong></div>
            <div><small>Starts</small><strong>{new Date(String(row.starts_at)).toLocaleString('en-GB', { timeZone: 'Europe/London' })}</strong></div>
            <div><small>Ends</small><strong>{new Date(String(row.ends_at)).toLocaleString('en-GB', { timeZone: 'Europe/London' })}</strong></div>
          </div>
        </li>)}</ul>
      </details>}
    </section>
    {owner && <>
      <section className="panel">
        <details className="project-source" open={rules.length === 0}>
          <summary>Add a capacity rule</summary>
          <form className="stack" action={saveCapacityRule}>
            <div className="form-grid">
              <label>Member ID<input name="member_id" required placeholder="uuid" /></label>
              <label>Weekday (0 Sun – 6 Sat)<input name="weekday" type="number" min={0} max={6} required defaultValue={1} /></label>
              <label>Effective from<input name="effective_from" type="date" required defaultValue={londonToday()} /></label>
              <label>Start minute<input name="start_minute" type="number" min={0} max={1440} required defaultValue={540} /></label>
              <label>End minute<input name="end_minute" type="number" min={0} max={1440} required defaultValue={1020} /></label>
              <label>Reserve (bps)<input name="reserve_bps" type="number" min={0} max={10000} defaultValue={0} /></label>
              <label>Weekly minutes<input name="weekly_minutes" type="number" min={0} /></label>
              <label>Skills (comma separated)<input name="skills" placeholder="design,joinery" /></label>
            </div>
            <button className="button">Save capacity rule</button>
          </form>
        </details>
      </section>
      <section className="panel">
        <details className="project-source">
          <summary>Add a capacity block</summary>
          <form className="stack" action={saveCapacityBlock}>
            <div className="form-grid">
              <label>Member ID<input name="member_id" required placeholder="uuid" /></label>
              <label>Origin<select name="origin" defaultValue="leave">
                <option value="leave">Leave</option><option value="travel">Travel</option><option value="admin">Admin</option>
                <option value="manual">Manual</option><option value="calendar">Calendar</option>
              </select></label>
              <label>Starts at<input name="starts_at" type="datetime-local" required /></label>
              <label>Ends at<input name="ends_at" type="datetime-local" required /></label>
              <label>Title<input name="title" maxLength={160} /></label>
              <label>Project reference<input name="project_ref" placeholder="optional uuid" /></label>
            </div>
            <button className="button secondary">Save capacity block</button>
          </form>
        </details>
      </section>
    </>}
    <Link className="text-link" href="/projects">Back to projects</Link>
  </Shell>;
}
