'use server';

import { createHash } from 'node:crypto';
import { redirect } from 'next/navigation';
import { formRevision } from '../../../lib/record-revision';
import { isPortalToken, isUuid } from '../../../lib/client-portal';
import { systemClient } from '../../../lib/supabase';

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const page = (token: string, notice: string, anchor = '') => `/client/${token}?notice=${notice}${anchor}`;
const nameIsValid = (value: string) => value.length >= 1 && value.length <= 120;
const noteIsValid = (value: string) => value.length <= 500;

export async function decidePortalDecision(form: FormData) {
  const token = String(form.get('token') ?? '');
  if (!isPortalToken(token)) redirect('/');
  const decision = String(form.get('decision') ?? '');
  const outcome = String(form.get('outcome') ?? '');
  const name = String(form.get('name') ?? '').trim();
  const note = String(form.get('note') ?? '').trim();
  if (!isUuid(decision) || !['approved', 'declined'].includes(outcome) || !nameIsValid(name) || !noteIsValid(note)) {
    redirect(page(token, 'invalid', '#decisions'));
  }
  const { data, error } = await systemClient().rpc('studio_client_decide', {
    link_hash: hash(token), decision, decision_outcome: outcome, client_name: name, note: note || null
  });
  redirect(page(token, error || !data ? 'invalid' : outcome === 'approved' ? 'approved' : 'declined', '#decisions'));
}

export async function signPortalProject(form: FormData) {
  const token = String(form.get('token') ?? '');
  if (!isPortalToken(token)) redirect('/');
  const name = String(form.get('name') ?? '').trim();
  const revision = formRevision(form.get('revision'));
  if (revision === null) redirect(page(token, 'signoff-changed', '#sign-off'));
  if (!nameIsValid(name) || form.get('confirm') !== 'yes') redirect(page(token, 'invalid', '#sign-off'));
  const { data, error } = await systemClient().rpc('studio_client_sign', {
    link_hash: hash(token), client_name: name, expected_revision: revision
  });
  redirect(page(token, error || !data ? 'signoff-changed' : 'signed', '#sign-off'));
}
