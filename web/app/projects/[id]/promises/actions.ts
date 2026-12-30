'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../../../lib/access';
import { promiseLabels, promiseNumber } from '../../../../lib/client-promises';
import { isEmail, isEnquiryId, studioDate, team } from '../../../../lib/studio';

const field = (form: FormData, key: string) => String(form.get(key) ?? '').trim();
const banner = (project: string, code: string, id?: string): never =>
  redirect(`/projects/${project}/promises?notice=${code}${id ? `#promise-${id}` : ''}`);

function identity(form: FormData) {
  const project = field(form, 'project');
  if (!isEnquiryId(project)) redirect('/projects');
  const id = field(form, 'promise');
  const event = field(form, 'event');
  const revision = promiseNumber(field(form, 'revision'));
  if (!isEnquiryId(id) || !isEnquiryId(event) || revision === null) banner(project, 'invalid');
  return { project, id, event, revision };
}

export async function savePromise(form: FormData) {
  const { db, owner } = await requireMember();
  const { project, id, event, revision } = identity(form);
  if (!owner) banner(project, 'denied', id);
  const [kind, assignee] = field(form, 'assignee').split(':');
  const agent = kind === 'agent' && Object.hasOwn(team, assignee) ? assignee : null;
  const person = kind === 'person' && isEnquiryId(assignee) ? assignee : null;
  const proof = field(form, 'evidence');
  const task = proof === 'email' ? field(form, 'task') : null;
  const recipient = proof === 'email' ? field(form, 'recipient').toLowerCase() : null;
  const handover = proof === 'handover' ? promiseNumber(field(form, 'handover')) : null;
  const due = field(form, 'due');
  const share = field(form, 'share') === 'yes';
  if ((!agent && !person) || !studioDate(due) || !['none','email','handover'].includes(proof) ||
      (proof === 'email' && (!isEnquiryId(task) || !recipient || !isEmail(recipient))) ||
      (proof === 'handover' && !handover)) banner(project, 'invalid', id);
  const { data, error } = await db.rpc('studio_save_client_promise', {
    p_project: project, p_id: id, p_event: event, p_prior: revision, p_title: field(form, 'title'),
    p_step: field(form, 'step'), p_due: due, p_agent: agent, p_person: person, p_task: task, p_expected_recipient: recipient,
    p_handover: handover, p_client_title: share ? field(form, 'public_title') : null,
    p_client_step: share ? field(form, 'public_step') : null
  });
  banner(project, !error && data ? 'saved' : 'changed', id);
}

export async function changePromiseState(form: FormData) {
  const { db, owner } = await requireMember();
  const { project, id, event, revision } = identity(form);
  const next = field(form, 'state');
  const mail = field(form, 'mail') || null;
  if (!Object.hasOwn(promiseLabels, next) || (mail && !isEnquiryId(mail))) banner(project, 'invalid', id);
  if (next === 'delivered' && !owner) banner(project, 'denied', id);
  const { data, error } = await db.rpc('studio_update_client_promise_state', {
    p_project: project, p_id: id, p_event: event, p_prior: revision, p_state: next,
    p_note: field(form, 'note') || null, p_mail: mail
  });
  banner(project, !error && data ? (next === 'delivered' ? 'delivered' : 'saved') : next === 'delivered' ? 'unverified' : 'changed', id);
}


export async function unsharePromise(form: FormData) {
  const { db, owner } = await requireMember();
  const { project, id, event, revision } = identity(form);
  if (!owner) banner(project, 'denied', id);
  const { data, error } = await db.rpc('studio_unshare_client_promise', {
    p_project: project, p_id: id, p_event: event, p_prior: revision
  });
  banner(project, !error && data ? 'unshared' : 'changed', id);
}
