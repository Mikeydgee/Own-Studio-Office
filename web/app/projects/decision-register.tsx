import { randomUUID } from 'node:crypto';
import Link from 'next/link';
import { decisionKinds, decisionOutcomes, type DrawingReference, type ProjectDecision } from '../../lib/project-decisions';
import { showProjectDate } from '../../lib/project';
import { londonTime } from '../../lib/studio-time';
import { resolveProjectDecision, saveProjectDecision } from './actions';
import { projectDecisionHistoryHref } from './project-context-data';

export const decisionPageSize = 15;
const pounds = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', signDisplay: 'exceptZero' });

const notices = {
  created: 'Decision added to the register.',
  saved: 'Decision updated.',
  closed: 'Outcome recorded.',
  duplicate: 'This decision has already been saved.',
  invalid: 'Check the title, details and impacts. Enter costs in pounds with up to two decimal places and working days as a whole number.',
  changed: 'The decision changed while you were working. Review the updated entry and try again.',
  drawing: 'Choose a drawing issue from this project that is still current.',
  outcome: 'Enter an outcome, its date and a short evidence note or reason.',
  owner: 'A studio owner can record the outcome.',
  failed: 'The decision could not be saved. Refresh the project and try again.'
};

function DecisionFields({ project, drawings, decision, preferred }: {
  project: string; drawings: DrawingReference[]; decision?: ProjectDecision; preferred?: DrawingReference | null
}) {
  const current = decision?.drawing ?? (!decision ? preferred : null);
  const options = current && !drawings.some(({ id }) => current.id === id) ? [current, ...drawings] : drawings;
  return <form action={saveProjectDecision} className="stack project-action">
    <input type="hidden" name="project" value={project} />
    <input type="hidden" name="decision_id" value={decision?.id ?? randomUUID()} />
    {decision && <><input type="hidden" name="operation" value="edit" /><input type="hidden" name="version" value={decision.version} /></>}
    <label>Title<input name="title" maxLength={160} defaultValue={decision?.title} required /></label>
    <div className="form-grid">
      <label>Type<select name="kind" defaultValue={decision?.kind ?? 'design'}>
        {Object.entries(decisionKinds).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      <label>Decision needed by<input type="date" name="needed_by" defaultValue={decision?.needed_by ?? ''} /></label>
    </div>
    <label>Decision or change requested<textarea name="detail" rows={3} maxLength={2000} defaultValue={decision?.detail} required /></label>
    <label className="checkbox"><input name="blocks_work" type="checkbox" value="yes" defaultChecked={decision?.blocks_work} /> Blocks project work</label>
    <div className="form-grid">
      <label>Cost change (£)<input name="cost_impact" maxLength={11} defaultValue={decision?.cost_impact_pence != null ? (decision.cost_impact_pence / 100).toFixed(2) : ''} /></label>
      <label>Programme change (working days)<input name="programme_days" maxLength={5} defaultValue={decision?.programme_days ?? ''} /></label>
    </div>
    <p className="muted">Leave an impact blank if it’s unknown. Use a minus for a saving or a shorter programme.</p>
    <label>Drawing issue<select name="drawing_issue_id" defaultValue={current?.id ?? ''}>
      <option value="">No drawing linked</option>
      {options.map(({ id, drawing_ref, revision, voided_at }) => <option key={id} value={id}>{drawing_ref} · Rev {revision}{voided_at ? ' (recorded in error)' : ''}</option>)}
    </select></label>
    <button className="button">{decision ? 'Save changes' : 'Add decision'}</button>
  </form>;
}

function OutcomeForm({ project, id, version, today }: { project: string; id: string; version: number; today: string }) {
  return <form action={resolveProjectDecision} className="stack project-action">
    <input type="hidden" name="project" value={project} />
    <input type="hidden" name="decision_id" value={id} />
    <input type="hidden" name="version" value={version} />
    <div className="form-grid">
      <label>Outcome<select name="outcome" defaultValue="" required>
        <option value="" disabled>Choose an outcome</option>
        {Object.entries(decisionOutcomes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      <label>Outcome date<input type="date" name="outcome_on" defaultValue={today} max={today} required /></label>
    </div>
    <label>Evidence or reason<textarea name="evidence" rows={3} maxLength={1000} required placeholder="For example, client email of 8 December approving revision P03" /></label>
    <button className="button secondary">Record outcome</button>
  </form>;
}

export function DecisionRegister({ project, entries, drawings, preferred, owner, notice, page, focused, focusRequested }: {
  project: string; entries: ProjectDecision[] | null; drawings: DrawingReference[]; preferred: DrawingReference | null;
  owner: boolean; notice?: string; page: number; focused?: ProjectDecision | null; focusRequested?: boolean;
}) {
  const today = londonTime().date;
  const pageUrl = (number: number) => `/projects/${project}?decisions=${number}#decisions`;
  const visibleEntries = entries?.slice(0, decisionPageSize) ?? [];
  const orderedEntries = focused ? [focused, ...visibleEntries.filter(({ id }) => id !== focused.id)] : visibleEntries;
  return <section className="panel project-card" id="decisions" aria-labelledby="decisions-title">
    <div className="panel-heading"><h2 id="decisions-title">Decisions and changes</h2></div>
    <div className="project-card-body">
      {notice && Object.hasOwn(notices, notice) && <p className="notice" role={['created', 'saved', 'closed', 'duplicate'].includes(notice) ? 'status' : 'alert'}>
        {notices[notice as keyof typeof notices]}
      </p>}
      {focusRequested && !focused && <p role="status">That decision record could not be opened for this project.</p>}
      {entries === null ? <p role="status">The decisions register is unavailable.</p> :
        <details className="project-source" open={Boolean(preferred) || notice === 'invalid'}>
          <summary>Add a decision or scope change</summary>
          <DecisionFields project={project} drawings={drawings} preferred={preferred} />
        </details>}
        {orderedEntries.length ? <ul className="project-activity" aria-label="Project decisions">
          {orderedEntries.map((entry) => {
            const { id, status, needed_by, cost_impact_pence, programme_days, drawing } = entry;
            const overdue = status === 'open' && needed_by && needed_by < today;
            const blocked = status === 'open' && entry.blocks_work;
            return <li key={id} id={`decision-${id}`}>
              {focused?.id === id && <Link className="text-link" href={status === 'open'
                ? `/projects/${project}#decisions` : projectDecisionHistoryHref(project)}>
                {status === 'open' ? 'Back to open decisions' : 'Back to decision history'}
              </Link>}
              <div className="project-buttons"><strong>{entry.title}</strong>
                <span className="status" data-status={blocked || overdue ? 'attention' : status === 'approved' ? 'done' : undefined}>
                  {status === 'open' ? (blocked ? 'Blocking work' : 'Open') : decisionOutcomes[status]}
                </span>
              </div>
              <small className="muted">{decisionKinds[entry.kind]}{needed_by ? ` · ${overdue ? 'Overdue since' : 'Needed by'} ${showProjectDate(needed_by)}` : ''}</small>
              <p className="prose">{entry.detail}</p>
              <dl className="project-facts">
                <div><dt>Cost change</dt><dd>{cost_impact_pence === null ? 'To confirm' : pounds.format(cost_impact_pence / 100)}</dd></div>
                <div><dt>Programme change</dt><dd>{programme_days === null ? 'To confirm' : `${programme_days > 0 ? '+' : ''}${programme_days} working ${Math.abs(programme_days) === 1 ? 'day' : 'days'}`}</dd></div>
                {drawing && <div><dt>Drawing issue</dt><dd><Link className="text-link" href="#drawing-issues">{drawing.drawing_ref} · Rev {drawing.revision}</Link>{drawing.voided_at && ' · Recorded in error'}</dd></div>}
                {entry.outcome_on && <div><dt>Outcome date</dt><dd>{showProjectDate(entry.outcome_on)}</dd></div>}
              </dl>
              {entry.outcome_evidence && <p className="prose">{entry.outcome_evidence}</p>}
              {status === 'open' && <details className="project-source"><summary>Edit open decision</summary>
                <DecisionFields project={project} drawings={drawings} decision={entry} />
              </details>}
              {status === 'open' && owner && <details className="project-source"><summary>Record outcome</summary>
                <OutcomeForm project={project} id={id} version={entry.version} today={today} />
              </details>}
            </li>;
          })}
        </ul> : entries !== null && <p className="muted">{page ? 'There are no decisions on this page.' : 'No project decisions recorded yet.'}</p>}
        {entries && (page > 0 || entries.length > decisionPageSize) && <nav className="project-buttons project-action" aria-label="Decision pages">
          {page > 0 && <Link className="text-link" href={pageUrl(page - 1)}>Previous decisions</Link>}
          {entries.length > decisionPageSize && <Link className="text-link" href={pageUrl(page + 1)}>More decisions</Link>}
        </nav>}
    </div>
  </section>;
}
