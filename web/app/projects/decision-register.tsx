'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { Plus, ShieldCheck } from 'lucide-react';
import { decisionKinds, decisionOutcomes, decisionGuidance, type DrawingReference, type ProjectDecision } from '../../lib/project-decisions';
import { showProjectDate, type ProjectPanelState } from '../../lib/project';
import { londonTime } from '../../lib/studio-time';
import { resolveProjectDecision, saveProjectDecision, type DecisionState, type OutcomeState } from './actions';
import { projectDecisionHistoryHref } from './project-context-data';
import { ProjectDialog } from './dialog';
import { useProjectPanel } from './panel-state';
import { decisionPageSize } from './project-limits';
import styles from './projects.module.css';

const PANELS = ['decision-new', 'decision-edit', 'decision-outcome'] as const;

const notices: Record<string, string> = {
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

function DecisionFields({ project, drawings, decision, preferred, draftId, onCancel }: {
  project: string; drawings: DrawingReference[]; decision?: ProjectDecision;
  preferred?: DrawingReference | null; draftId?: string; onCancel?: () => void;
}) {
  const [state, action, pending] = useActionState(saveProjectDecision, {} as DecisionState);
  const entered = state.values;
  const current = decision?.drawing ?? (!decision ? preferred : null);
  const options = current && !drawings.some(({ id }) => current.id === id) ? [current, ...drawings] : drawings;
  const kind = entered?.kind ?? decision?.kind ?? 'design';
  const drawing = entered?.drawing_issue_id ?? current?.id ?? '';
  const cost = entered?.cost_impact ?? (decision?.cost_impact_pence != null ? (decision.cost_impact_pence / 100).toFixed(2) : '');
  const programme = entered?.programme_days ?? (decision?.programme_days != null ? String(decision.programme_days) : '');
  const blocks = entered ? entered.blocks_work : decision?.blocks_work ?? false;
  return <form action={action} className="stack">
    <input type="hidden" name="project" value={project} />
    <input type="hidden" name="decision_id" value={decision?.id ?? draftId ?? ''} />
    {decision && <><input type="hidden" name="operation" value="edit" /><input type="hidden" name="version" value={decision.version} /></>}
    <label>Title<input name="title" maxLength={160} defaultValue={entered?.title ?? decision?.title} required autoFocus /></label>
    <div className="form-grid">
      <label>Type<select name="kind" defaultValue={kind}>
        {Object.entries(decisionKinds).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      <label>Decision needed by<input type="date" name="needed_by" defaultValue={entered?.needed_by ?? decision?.needed_by ?? ''} /></label>
    </div>
    <label>Decision or change requested<textarea name="detail" rows={3} maxLength={2000} defaultValue={entered?.detail ?? decision?.detail} required /></label>
    <label className="checkbox"><input name="blocks_work" type="checkbox" value="yes" defaultChecked={blocks} /> Blocks project work</label>
    <div className="form-grid">
      <label>Cost change (£)<input name="cost_impact" maxLength={11} defaultValue={cost} placeholder="Leave blank if unconfirmed" /></label>
      <label>Programme change (working days)<input name="programme_days" maxLength={5} defaultValue={programme} placeholder="Leave blank if unconfirmed" /></label>
    </div>
    <p className="muted">Leave an impact blank when it is still unconfirmed. Enter 0 when there is no extra cost or time. Use a minus for a saving or a shorter programme.</p>
    <label>Drawing issue<select name="drawing_issue_id" defaultValue={drawing}>
      <option value="">No drawing linked</option>
      {options.map(({ id, drawing_ref, revision, voided_at }) => <option key={id} value={id}>{drawing_ref} · Rev {revision}{voided_at ? ' (recorded in error)' : ''}</option>)}
    </select></label>
    {state.error && <p className="notice" role="alert">{state.error}</p>}
    <div className={styles.formActions}>
      <button className="button" disabled={pending}>{pending ? 'Saving…' : decision ? 'Save changes' : 'Add decision'}</button>
      {onCancel && <button type="button" className="button secondary" onClick={onCancel} disabled={pending}>Cancel</button>}
    </div>
  </form>;
}

function OutcomeForm({ project, id, version, today, title, onCancel }: {
  project: string; id: string; version: number; today: string; title: string; onCancel?: () => void;
}) {
  const [state, action, pending] = useActionState(resolveProjectDecision, {} as OutcomeState);
  const entered = state.values;
  return <form action={action} className="stack">
    <p className="prose"><strong>{title}</strong>. Record the client’s answer once it arrives. Closed decisions keep their evidence and stay readable.</p>
    <input type="hidden" name="project" value={project} />
    <input type="hidden" name="decision_id" value={id} />
    <input type="hidden" name="version" value={version} />
    <div className="form-grid">
      <label>Outcome<select name="outcome" defaultValue={entered?.outcome ?? ''} required autoFocus>
        <option value="" disabled>Choose an outcome</option>
        {Object.entries(decisionOutcomes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      <label>Outcome date<input type="date" name="outcome_on" defaultValue={entered?.outcome_on ?? today} max={today} required /></label>
    </div>
    <label>Evidence or reason<textarea name="evidence" rows={3} maxLength={1000} defaultValue={entered?.evidence ?? ''} required
      placeholder="For example, client email of 8 December approving revision P03" /></label>
    <p className="muted"><ShieldCheck size={14} aria-hidden /> Owner only. Approving a change is separate from final project sign-off.</p>
    {state.error && <p className="notice" role="alert">{state.error}</p>}
    <div className={styles.formActions}>
      <button className="button" disabled={pending}>{pending ? 'Recording…' : 'Record outcome'}</button>
      {onCancel && <button type="button" className="button secondary" onClick={onCancel} disabled={pending}>Cancel</button>}
    </div>
  </form>;
}

export function DecisionRegister({ project, entries, drawings, preferred, owner, notice, page, today: todayProp, draftId, initialPanel, focus, focused, focusRequested }: {
  project: string; entries: ProjectDecision[] | null; drawings: DrawingReference[]; preferred: DrawingReference | null;
  owner: boolean; notice?: string; page: number; today?: string; draftId?: string; initialPanel?: ProjectPanelState | null;
  focus?: ProjectDecision | null; focused?: ProjectDecision | null; focusRequested?: boolean;
}) {
  const today = todayProp ?? londonTime().date;
  const { open, openPanel, close } = useProjectPanel(project, PANELS, initialPanel);
  const pageUrl = (number: number) => `/projects/${project}?decisions=${number}#decisions`;
  const visibleEntries = entries?.slice(0, decisionPageSize) ?? [];
  const focusEntry = focused ?? focus ?? null;
  const orderedEntries = focusEntry && !visibleEntries.some(({ id }) => id === focusEntry.id)
    ? [focusEntry, ...visibleEntries] : visibleEntries;
  const selected = open?.decision
    ? entries?.find((entry) => entry.id === open.decision) ?? (focusEntry && focusEntry.id === open.decision ? focusEntry : null)
    : null;

  return <section className="panel project-card" id="decisions" aria-labelledby="decisions-title">
    <div className="panel-heading">
      <div><p className="eyebrow">Register</p><h2 id="decisions-title">Decisions and changes</h2></div>
      {entries !== null && <button type="button" className="button secondary" onClick={() => openPanel('decision-new', { hash: 'decisions' })}>
        <Plus size={15} aria-hidden /> Add decision
      </button>}
    </div>
    <div className={`project-card-body ${styles.stack}`}>
      {notice && Object.hasOwn(notices, notice) && <p className="notice" role={['created', 'saved', 'closed', 'duplicate'].includes(notice) ? 'status' : 'alert'}>
        {notices[notice as keyof typeof notices]}
      </p>}
      {focusRequested && !focusEntry && <p role="status">That decision record could not be opened for this project.</p>}
      {entries === null ? <p role="status" className="notice">The decisions register is unavailable. Refresh the project and try again.</p>
        : orderedEntries.length ? <ul className={styles.cardList} aria-label="Project decisions">
          {orderedEntries.map((entry) => {
            const guidance = decisionGuidance(entry, today, owner);
            const overdue = guidance.overdue;
            const isFocused = focusEntry?.id === entry.id;
            return <li key={entry.id} id={`decision-${entry.id}`} className={styles.card} data-tone={guidance.tone}>
              {isFocused && <Link className="text-link" href={entry.status === 'open'
                ? `/projects/${project}#decisions` : projectDecisionHistoryHref(project)}>
                {entry.status === 'open' ? 'Back to open decisions' : 'Back to decision history'}
              </Link>}
              <div className={styles.cardHead}>
                <div className={styles.cardTitle}>
                  <small className="eyebrow">{decisionKinds[entry.kind]}</small>
                  <h3>{entry.title}</h3>
                </div>
                <span className="status" data-status={guidance.tone === 'urgent' ? 'attention' : guidance.tone === 'clear' ? 'done' : undefined}>
                  {guidance.statusLabel}
                </span>
              </div>
              <p className={styles.metaLine}>
                {entry.needed_by ? <strong>{overdue ? 'Overdue since' : 'Needed by'} {showProjectDate(entry.needed_by)}</strong> : <span>No deadline set</span>}
                {guidance.ownerOnly && <span className={styles.ownerTag}>Owner records outcome</span>}
              </p>
              <p className="prose">{entry.detail}</p>
              <dl className={styles.factRow}>
                <div><dt>Cost change</dt><dd data-unconfirmed={entry.cost_impact_pence === null || undefined}>{guidance.impact.cost}</dd></div>
                <div><dt>Programme change</dt><dd data-unconfirmed={entry.programme_days === null || undefined}>{guidance.impact.programme}</dd></div>
                {entry.drawing && <div><dt>Drawing issue</dt><dd><Link className="text-link" href="#drawing-issues">{entry.drawing.drawing_ref} · Rev {entry.drawing.revision}</Link>{entry.drawing.voided_at && ' · Recorded in error'}</dd></div>}
                {entry.outcome_on && <div><dt>Outcome date</dt><dd>{showProjectDate(entry.outcome_on)}</dd></div>}
              </dl>
              {entry.outcome_evidence && <p className={styles.evidence}><strong>Evidence:</strong> {entry.outcome_evidence}</p>}
              {guidance.evidenceNeeded && entry.status === 'open' && <p className={styles.nextStep}><strong>Needed to close:</strong> {guidance.evidenceNeeded}</p>}
              <p className={styles.nextStep}><strong>Next step:</strong> {guidance.nextStep}</p>
              {entry.status === 'open' && <div className={styles.cardActions}>
                {owner && <button type="button" className="button" onClick={() => openPanel('decision-outcome', { decision: entry.id, hash: `decision-${entry.id}` })}>Record outcome</button>}
                <button type="button" className="button secondary" onClick={() => openPanel('decision-edit', { decision: entry.id, hash: `decision-${entry.id}` })}>Edit decision</button>
              </div>}
            </li>;
          })}
        </ul> : <div className={styles.empty}>
          <p>{page > 0 ? 'There are no decisions on this page.' : 'No project decisions recorded yet. Add a design decision or scope change so its evidence stays traceable.'}</p>
          {page === 0 && <button type="button" className="button" onClick={() => openPanel('decision-new', { hash: 'decisions' })}><Plus size={15} aria-hidden /> Add the first decision</button>}
        </div>}
      {entries !== null && (page > 0 || entries.length > decisionPageSize) && <nav className="project-buttons" aria-label="Decision pages">
        {page > 0 && <Link className="text-link" href={pageUrl(page - 1)}>Previous decisions</Link>}
        {entries.length > decisionPageSize && <Link className="text-link" href={pageUrl(page + 1)}>More decisions</Link>}
      </nav>}
    </div>

    {open?.panel === 'decision-new' && <ProjectDialog titleId="decision-dialog-title" eyebrow="Decisions and changes" title="Add a decision or change" wide
      meta={<span>Staff can add decisions. Only the owner records the outcome.</span>} onClose={close}>
      <DecisionFields project={project} drawings={drawings} preferred={preferred} draftId={draftId} onCancel={close} />
    </ProjectDialog>}
    {open?.panel === 'decision-edit' && <ProjectDialog titleId="decision-dialog-title" eyebrow="Decisions and changes" title="Edit open decision" wide
      meta={selected ? <span>{selected.title}</span> : undefined} onClose={close}>
      {selected && selected.status === 'open'
        ? <DecisionFields project={project} drawings={drawings} decision={selected} draftId={draftId} onCancel={close} />
        : <p className="notice" role="alert">{entries === null ? 'The decisions register is unavailable. Refresh and try again.' : 'That decision is no longer open, or it is not on this page. Refresh the register.'}</p>}
    </ProjectDialog>}
    {open?.panel === 'decision-outcome' && <ProjectDialog titleId="decision-dialog-title" eyebrow="Owner only" title="Record the outcome" wide
      meta={selected ? <span>{selected.title}</span> : undefined} onClose={close}>
      {selected && selected.status === 'open' && owner
        ? <OutcomeForm project={project} id={selected.id} version={selected.version} today={today} title={selected.title} onCancel={close} />
        : <p className="notice" role="alert">{!owner ? 'Only the studio owner records the outcome.'
          : entries === null ? 'The decisions register is unavailable. Refresh and try again.'
          : 'That decision is no longer open, or it is not on this page. Refresh the register.'}</p>}
    </ProjectDialog>}
  </section>;
}
