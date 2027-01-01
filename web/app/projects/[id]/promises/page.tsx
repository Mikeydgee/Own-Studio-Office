import { randomUUID } from 'node:crypto';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireMember } from '../../../../lib/access';
import { promiseLabels, type ProjectPromise, type PromiseChoices } from '../../../../lib/client-promises';
import { showProjectDate } from '../../../../lib/project';
import { isEnquiryId, team } from '../../../../lib/studio';
import { Shell } from '../../../shell';
import { changePromiseState, savePromise, unsharePromise } from './actions';

export const dynamic = 'force-dynamic';
const limit = 25;
const recordedTime = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London'
});
const unavailable = 'The promise could not be checked or saved. Reload the latest record first.';
const notices: Record<string, string> = {
  saved: 'Promise updated. No message was sent.',
  delivered: 'Delivery evidence recorded. No message was sent.',
  unverified: 'Delivery could not be verified for this promise. Check its exact evidence or record Outcome unknown.',
  invalid: 'Check the required details and selected evidence.',
  denied: 'A studio owner is needed for that change.',
  unshared: 'Removed from the named Client Viewer. The internal record was kept.',
  changed: unavailable
};
const alertNotices = new Set(['unverified', 'invalid', 'denied', 'changed']);

function KeyFields({ project, row }: { project: string; row?: ProjectPromise }) {
  return <>
    <input type="hidden" name="project" value={project} />
    <input type="hidden" name="promise" value={row?.id ?? randomUUID()} />
    <input type="hidden" name="event" value={randomUUID()} />
    <input type="hidden" name="revision" value={row?.revision ?? 0} />
  </>;
}

function Details({ project, choices, row }: { project: string; choices: PromiseChoices; row?: ProjectPromise }) {
  const assignee = row?.assignee_person ? `person:${row.assignee_person}` : `agent:${row?.assignee_agent ?? 'michael'}`;
  return <details className="project-source">
    <summary>{row ? 'Edit promise details' : 'Add a client promise'}</summary>
    <form className="stack" action={savePromise}>
      <KeyFields project={project} row={row} />
      <label>Internal title<input name="title" required maxLength={160} defaultValue={row?.title} /></label>
      <label>Next step for the studio<textarea name="step" required maxLength={600} rows={2} defaultValue={row?.next_step} /></label>
      <div className="form-grid">
        <label>Due date<input name="due" required type="date" defaultValue={row?.due_on} /></label>
        <label>Responsible person or Desk agent<select name="assignee" defaultValue={assignee} required>
          <optgroup label="Desk agents">{Object.entries(team).map(([key, a]) => <option key={key} value={`agent:${key}`}>{a.name} · {a.role}</option>)}</optgroup>
          <optgroup label="Studio members">{choices.people.map((person) => <option key={person.id} value={`person:${person.id}`}>{person.label}</option>)}</optgroup>
          {row?.assignee_person && !choices.people.some((person) => person.id === row.assignee_person) &&
            <option value={assignee} disabled>Previous assignee is no longer enabled</option>}
        </select></label>
      </div>
      <fieldset className="stack">
        <legend>What can prove delivery?</legend>
        <label>Proof to expect<select name="evidence" defaultValue={row?.email_task_id ? 'email' : row?.handover_revision ? 'handover' : 'none'}>
          <option value="none">Not linked yet</option>
          <option value="email">Provider-confirmed delivery of the exact task email</option>
          <option value="handover">Named client signed the exact handover revision</option>
        </select></label>
        <label>Task (email proof only)<select name="task" defaultValue={row?.email_task_id ?? ''}>
          <option value="">Select the task for this promise</option>
          {choices.tasks.map((task) => <option key={task.id} value={task.id}>{task.title}</option>)}
          {row?.email_task_id && !choices.tasks.some((task) => task.id === row.email_task_id) &&
            <option value={row.email_task_id}>Previously linked task</option>}
        </select></label>
        <label>Expected recipient (email proof only)<input type="email" name="recipient" maxLength={254} defaultValue={row?.expected_recipient ?? ''} /></label>
        <label>Handover revision (handover proof only)<select name="handover" defaultValue={row?.handover_revision ?? ''}>
          <option value="">Select the promised revision</option>
          {choices.handover.map((revision) => <option key={revision} value={revision}>Revision {revision}</option>)}
        </select></label>
        <small className="muted">A queued email, a provider accepting it, a closed task or a successful background check is not proof of delivery.</small>
      </fieldset>
      <fieldset className="stack">
        <legend>Optional client view</legend>
        <label className="checkbox"><input name="share" type="checkbox" value="yes" defaultChecked={Boolean(row?.client_title)} /> Share a separate summary in the named Client Viewer</label>
        <label>Client-safe title<input name="public_title" maxLength={160} defaultValue={row?.client_title ?? ''} /></label>
        <label>Client-safe next step<textarea name="public_step" maxLength={360} rows={2} defaultValue={row?.client_next_step ?? ''} /></label>
        <small className="muted">Only these two fields, the due date and the status are shared. Saving does not send a message.</small>
      </fieldset>
      <button className="button">{row ? 'Save details' : 'Create promise'}</button>
    </form>
  </details>;
}

export default async function ProjectPromises({ params, searchParams }: {
  params: Promise<{id: string}>;
  searchParams: Promise<{ notice?: string; promise?: string; page?: string }>;
}) {
  const [{ id }, filters, { db, owner, uid }] = await Promise.all([params, searchParams, requireMember()]);
  if (!isEnquiryId(id)) notFound();
  const page = filters.page && /^[1-9]\d{0,3}$/.test(filters.page) ? Number(filters.page) : 1;
  const from = (page - 1) * limit;
  const [project, batch, pinned, optionResult] = await Promise.all([
    db.from('studio_projects').select('title').eq('id', id).maybeSingle(),
    db.from('studio_client_promises').select('*', { count: 'exact' }).eq('project_id', id)
      .order('due_on').order('id').range(from, from + limit - 1),
    isEnquiryId(filters.promise) ? db.from('studio_client_promises').select('*')
      .eq('project_id', id).eq('id', filters.promise).maybeSingle() : null,
    owner ? db.rpc('studio_client_promise_choices', { p_project: id }) : null
  ]);
  if (!project.data && !project.error) notFound();
  const choices = optionResult?.error ? null : optionResult?.data as PromiseChoices | null;
  const rows = (batch.data ?? []) as ProjectPromise[];
  const focus = pinned?.data as ProjectPromise | null;
  const shown = focus ? [focus, ...rows.filter((row) => row.id !== focus.id)] : rows;

  return <Shell active="projects" owner={owner}>
    <header className="page-heading"><div>
      <Link className="text-link" href={`/projects/${id}`}>Back to project</Link>
      <h1>Client promises<span className="period" aria-hidden="true" /></h1>
      <p>{project.data?.title ?? 'Project details unavailable'}</p>
    </div>{owner && <Link className="button secondary" href="/follow-ups/promises">Due and blocked promises</Link>}</header>
    {filters.notice && Object.hasOwn(notices, filters.notice) && <p className="notice" role={alertNotices.has(filters.notice) ? 'alert' : 'status'}>{notices[filters.notice]}</p>}
    {owner && <section className="panel project-card"><div className="project-card-body">
      {choices ? <Details project={id} choices={choices} /> : <p role="alert">{unavailable}</p>}
    </div></section>}
    {batch.error || pinned?.error ? <p role="alert">Some promise records are unavailable. Try again.</p> : null}
    {!batch.error && !shown.length && <p>No promises are recorded for this project.</p>}
    {shown.map((row) => {
      const responsible = row.assignee_agent ? team[row.assignee_agent].name :
        choices?.people.find((person) => person.id === row.assignee_person)?.label ??
        (row.assignee_person === uid ? 'You' : owner ? 'Reassignment needed' : 'Named studio member');
      const mail = choices?.mail.filter((receipt) => receipt.promise === row.id) ?? [];
      return <section key={row.id} id={`promise-${row.id}`} aria-labelledby={`title-${row.id}`} className="panel project-card">
        <div className="panel-heading"><h2 id={`title-${row.id}`}>{row.title}</h2><span className="status">{promiseLabels[row.state]}</span></div>
        <div className="project-card-body stack">
          <p>{row.next_step}</p>
          <p className="muted">Due {showProjectDate(row.due_on)} · {responsible} · Updated {recordedTime.format(new Date(row.updated_at))}</p>
          {row.state_note && <p>{row.state_note}</p>}
          {row.client_title && <>
            <p>Shared in the named Client Viewer: <strong>{row.client_title}</strong></p>
            {owner && <form action={unsharePromise}><KeyFields project={id} row={row} />
              <button className="button secondary">Stop sharing this summary</button>
            </form>}
          </>}
          {row.evidence && <div aria-label="Delivery evidence">
            <strong>{row.evidence.kind === 'provider_delivery' ? 'Provider confirmed delivery' : 'Named client acknowledged handover'}</strong>
            <p>{recordedTime.format(new Date(row.evidence.occurred_at))} UK time
              {row.evidence.subject ? ` · ${row.evidence.subject}` : ` · Handover revision ${row.evidence.revision}`}</p>
            {owner && <small className="muted">
              {row.evidence.provider_ref ? `Provider reference: ${row.evidence.provider_ref}` : 'Stored exact handover receipt'}
              {' · '}{row.evidence.kind === 'provider_delivery' ? 'Approved by ' : 'Acknowledged by '}
              {row.evidence.actor_label ?? choices?.people.find((person) => person.id === row.evidence?.actor)?.label ?? row.evidence.actor}
            </small>}
          </div>}
          {row.state !== 'delivered' && <>
            {(owner || row.assignee_person === uid) && <form className="stack" action={changePromiseState}>
              <KeyFields project={id} row={row} />
              <label>Internal status<select name="state" defaultValue={row.state}>
                <option value="open">Open</option><option value="blocked">Blocked</option><option value="unknown">Outcome unknown</option>
              </select></label>
              <label>Reason (required if blocked or unknown)<textarea name="note" rows={2} maxLength={500} defaultValue={row.state_note ?? ''} /></label>
              <button className="button secondary">Update status</button>
            </form>}
            {owner && <div className="stack">
              {mail.length || row.handover_revision ? <form className="stack" action={changePromiseState}>
                <KeyFields project={id} row={row} /><input type="hidden" name="state" value="delivered" />
                {mail.length > 0 && <label>Exact delivered email<select name="mail" required defaultValue="">
                  <option value="" disabled>Choose the provider receipt</option>
                  {mail.map((proof) => <option key={proof.id} value={proof.id}>{proof.subject} · {proof.recipient}</option>)}
                </select></label>}
                {row.handover_revision && <p>Verify the named client receipt for revision {row.handover_revision}.</p>}
                <button className="button secondary">Check evidence and record delivery</button>
              </form> : <p className="muted">No verified delivery evidence yet. Nothing has been marked delivered.</p>}
              {choices && <Details project={id} row={row} choices={choices} />}
            </div>}
          </>}
        </div>
      </section>;
    })}
    {!batch.error && (page > 1 || (batch.count ?? 0) > from + limit) && <nav className="filters" aria-label="Promise pages">
      {page > 1 && <Link href={`?page=${page - 1}`}>Previous page</Link>}
      <span>Page {page}</span>
      {(batch.count ?? 0) > from + limit && <Link href={`?page=${page + 1}`}>Next page</Link>}
    </nav>}
  </Shell>;
}
