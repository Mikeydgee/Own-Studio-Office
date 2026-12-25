import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireMember } from '../../../../lib/access';
import { featureVisible } from '../../../../lib/rollout/flags';
import { remainingEffort } from '../../../../lib/rollout/f13-time';
import { formatPence, isUuid, londonToday } from '../../../../lib/rollout/shared';
import { Shell } from '../../../shell';
import { addManualTime, confirmTimeAction, saveEffortPlan, startTimerAction, stopTimerAction } from './actions';

export const dynamic = 'force-dynamic';

const notices: Record<string, { text: string; error?: boolean }> = {
  started: { text: 'Timer started. Only one timer can run for you at a time.' },
  stopped: { text: 'Timer stopped and submitted. Confirm the minutes before they count.' },
  added: { text: 'Manual minutes added as submitted. Confirm them before they count.' },
  confirmed: { text: 'Minutes confirmed. The cost reference is frozen.' },
  'plan-saved': { text: 'Remaining effort plan saved.' },
  'stop-prior-required': { text: 'Stop the running timer first. It was not changed automatically.', error: true },
  'missing-rate': { text: 'No internal rate is configured. Ask John to set the rate before confirming.', error: true },
  'stale-version': { text: 'This entry changed. Reload and confirm the latest version.', error: true },
  'own-time-only': { text: 'Staff can confirm their own time only.', error: true },
  denied: { text: 'Only John can change cost rates or effort plans.', error: true },
  disabled: { text: 'F13 is not enabled for this user.', error: true },
  invalid: { text: 'Check the minutes and entry fields.', error: true },
  'cost-failed': { text: 'Minutes were confirmed, but the private cost reference could not be stored. Tell John.', error: true },
  failed: { text: 'The time entry could not be saved.', error: true }
};

type EntryRow = Record<string, unknown>;

export default async function ProjectTimePage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notice?: string }>;
}) {
  const [{ id }, query, member] = await Promise.all([params, searchParams, requireMember()]);
  const { db, uid, owner, aal } = member;
  if (!isUuid(id)) notFound();
  const actor = { uid, role: owner ? 'owner' : 'staff', owner, enabled: true, aal };
  if (!featureVisible('F13', actor, process.env)) {
    return <Shell active="projects" owner={owner}>
      <header className="page-heading"><div><h1>Labour capture<span className="period" aria-hidden="true" /></h1>
        <p>F13 is not enabled for this user.</p></div></header>
    </Shell>;
  }
  const [projectResult, entriesResult] = await Promise.all([
    db.from('studio_projects').select('id,title').eq('id', id).maybeSingle(),
    db.from('studio_time_entry').select('*').eq('project_id', id)
      .order('started_at', { ascending: false }).limit(100)
  ]);
  if (!projectResult.data && !projectResult.error) notFound();
  const entries = (entriesResult.data ?? []) as EntryRow[];
  const entryIds = entries.map((entry) => String(entry.id));
  const [costsResult, plansResult] = await Promise.all([
    owner && entryIds.length ? db.from('studio_private_cost').select('entry_id,rate_version,rate_pence,cost_pence').in('entry_id', entryIds)
      : Promise.resolve({ data: [] as Record<string, unknown>[], error: null }),
    owner ? db.from('studio_effort_plan').select('*').eq('project_id', id).order('stage').order('role')
      : Promise.resolve({ data: [] as Record<string, unknown>[], error: null })
  ]);
  const costs = new Map(((costsResult.data ?? []) as Record<string, unknown>[]).map((row) => [String(row.entry_id), row]));
  const plans = (plansResult.data ?? []) as Record<string, unknown>[];
  const running = entries.find((entry) => entry.member_id === uid && entry.state === 'running') ?? null;
  const effort = owner ? remainingEffort(id, londonToday(), {
    plans: plans.map((plan) => ({
      projectId: String(plan.project_id), stage: String(plan.stage), role: String(plan.role),
      remainingMinutes: plan.remaining_minutes === null || plan.remaining_minutes === undefined ? null : Number(plan.remaining_minutes),
      baseMinutes: plan.base_minutes === null || plan.base_minutes === undefined ? null : Number(plan.base_minutes),
      unapprovedMinutes: plan.unapproved_minutes === null || plan.unapproved_minutes === undefined ? null : Number(plan.unapproved_minutes),
      asOf: plan.as_of ? String(plan.as_of) : null
    })), now: new Date().toISOString()
  }) : null;
  const message = query.notice ? notices[query.notice] : undefined;

  return <Shell active="projects" owner={owner}>
    <header className="page-heading"><div>
      <Link className="text-link" href={`/projects/${id}`}>Back to project</Link>
      <p className="eyebrow">Profit and scope</p>
      <h1>Labour capture<span className="period" aria-hidden="true" /></h1>
      <p>{String(projectResult.data?.title ?? 'Project')} · Staff submit their own minutes. Only John sees internal cost references.</p>
    </div></header>
    {message && <p className={message.error ? 'notice' : 'security-notice'} role={message.error ? 'alert' : 'status'}>{message.text}</p>}
    {entriesResult.error && <p role="alert" className="notice">Time entries are unavailable. Apply the rollout migration and refresh.</p>}
    <section className="panel">
      <div className="panel-heading"><h2>Timer</h2><span className="status">{running ? 'Running' : 'Stopped'}</span></div>
      {running ? <div className="stack">
        <p>Started {new Date(String(running.started_at)).toLocaleString('en-GB', { timeZone: 'Europe/London' })}. Stopping submits the elapsed minutes; it never auto-confirms them.</p>
        <form action={stopTimerAction}>
          <input type="hidden" name="entry" value={String(running.id)} />
          <input type="hidden" name="version" value={String(running.version ?? 1)} />
          <button className="button">Stop timer and submit</button>
        </form>
      </div> : <form className="stack" action={startTimerAction}>
        <input type="hidden" name="project" value={id} />
        <div className="form-grid">
          <label>Stage<input name="stage" maxLength={120} placeholder="Design" /></label>
          <label>Activity<input name="activity" maxLength={200} placeholder="Kitchen layout" /></label>
        </div>
        <button className="button">Start timer</button>
      </form>}
    </section>
    <section className="panel">
      <details className="project-source">
        <summary>Add manual minutes</summary>
        <form className="stack" action={addManualTime}>
          <input type="hidden" name="project" value={id} />
          <div className="form-grid">
            <label>Minutes<input name="minutes" type="number" min={1} max={1440} required /></label>
            <label>Stage<input name="stage" maxLength={120} /></label>
            <label>Activity<input name="activity" maxLength={200} /></label>
          </div>
          <button className="button secondary">Add as submitted</button>
        </form>
      </details>
    </section>
    <section className="panel">
      <div className="panel-heading"><h2>Time entries</h2><span className="status">{entries.length}</span></div>
      {entries.length === 0 ? <p className="empty">No time has been recorded for this project.</p>
        : <ul className="enquiry-list">{entries.map((entry) => {
          const cost = costs.get(String(entry.id));
          const state = String(entry.state);
          return <li key={String(entry.id)}>
            <div className="enquiry-row">
              <div><small>{String(entry.stage ?? 'Unassigned')} · {state}</small><strong>{String(entry.activity ?? 'Time entry')}</strong></div>
              <div><small>Member</small><strong>{String(entry.member_id) === uid ? 'You' : String(entry.member_id).slice(0, 8)}</strong></div>
              <div><small>Minutes</small><strong>{entry.minutes === null || entry.minutes === undefined ? '—' : String(entry.minutes)}</strong></div>
              {owner && <div><small>Private cost</small><strong>{cost ? `${formatPence(Number(cost.cost_pence))} · ${String(cost.rate_version)}` : 'Not calculated'}</strong></div>}
            </div>
            {state === 'submitted' && (owner || String(entry.member_id) === uid) && <form className="stack" action={confirmTimeAction}>
              <input type="hidden" name="entry" value={String(entry.id)} />
              <input type="hidden" name="version" value={String(entry.version ?? 1)} />
              <div className="form-grid">
                <label>Confirm minutes<input name="minutes" type="number" min={1} max={1440} required defaultValue={String(entry.minutes ?? '')} /></label>
              </div>
              <button className="button secondary">Confirm minutes</button>
            </form>}
          </li>;
        })}</ul>}
    </section>
    {owner && <section className="panel">
      <div className="panel-heading"><h2>Remaining effort</h2><span className="status">{effort?.complete ? 'Complete' : 'Unknown or stale'}</span></div>
      {effort && effort.ok ? <>
        <p>Remaining {effort.totalRemainingMinutes} min · base {effort.totalBaseMinutes} min · unapproved {effort.totalUnapprovedMinutes} min.</p>
        {effort.unknownRoles.length > 0 && <p className="notice">Unknown or stale: {effort.unknownRoles.join(', ')}</p>}
        {effort.stages.length > 0 && <ul className="enquiry-list">{effort.stages.map((stage) => <li key={`${stage.stage}-${stage.role}`}>
          <div className="enquiry-row">
            <div><small>{stage.stage}</small><strong>{stage.role}</strong></div>
            <div><small>Remaining</small><strong>{stage.remainingMinutes === null ? 'Unknown' : `${stage.remainingMinutes} min`}</strong></div>
            <div><small>Base / unapproved</small><strong>{stage.baseMinutes ?? '—'} / {stage.unapprovedMinutes}</strong></div>
            <div><small>As of</small><strong>{stage.asOf ?? 'Missing'}{stage.stale ? ' · stale' : ''}</strong></div>
          </div>
        </li>)}</ul>}
      </> : <p className="empty">No effort plan is recorded.</p>}
      <details className="project-source">
        <summary>Save an effort plan row</summary>
        <form className="stack" action={saveEffortPlan}>
          <input type="hidden" name="project" value={id} />
          <div className="form-grid">
            <label>Stage<input name="stage" required maxLength={120} /></label>
            <label>Role<input name="role" required maxLength={80} /></label>
            <label>Remaining minutes<input name="remaining_minutes" type="number" min={0} /></label>
            <label>Base minutes<input name="base_minutes" type="number" min={0} /></label>
            <label>Unapproved minutes<input name="unapproved_minutes" type="number" min={0} /></label>
          </div>
          <button className="button secondary">Save effort plan</button>
        </form>
      </details>
    </section>}
    <Link className="text-link" href={`/projects/${id}`}>Back to project</Link>
  </Shell>;
}
