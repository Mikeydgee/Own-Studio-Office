'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../../lib/access';
import { featureVisible } from '../../../lib/rollout/flags';
import { isUuid } from '../../../lib/rollout/shared';

const value = (form: FormData, key: string) => String(form.get(key) ?? '').trim();
const dispositions = ['in_scope', 'possible_extra', 'unclear', 'dismissed', 'scope_change', 'non_chargeable'];

export async function confirmScopeSignalFromRegister(form: FormData) {
  const member = await requireMember();
  const { db, uid, owner, aal } = member;
  const actor = { uid, role: owner ? 'owner' : 'staff', owner, enabled: true, aal };
  if (!featureVisible('F14', actor, process.env)) redirect('/projects/decisions?notice=disabled');
  if (!owner) redirect('/projects/decisions?notice=denied');
  const signalId = value(form, 'signal');
  const disposition = value(form, 'disposition');
  const holdWork = form.get('hold_work') === 'yes';
  if (!isUuid(signalId) || !dispositions.includes(disposition)) redirect('/projects/decisions?notice=invalid');
  const { data: row, error } = await db.from('studio_scope_signal').select('id,revision')
    .eq('id', signalId).maybeSingle();
  if (error || !row) redirect('/projects/decisions?notice=failed');
  const { error: updateError } = await db.from('studio_scope_signal').update({
    disposition, hold_work: holdWork, confirmed_by: uid, confirmed_at: new Date().toISOString(),
    revision: Number(row.revision ?? 1) + 1
  }).eq('id', signalId);
  if (updateError) redirect('/projects/decisions?notice=failed');
  redirect('/projects/decisions?notice=scope-confirmed');
}
