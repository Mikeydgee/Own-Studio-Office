'use server';

import { createHash } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { workerConfigured } from '../../../../lib/config';
import { formRevision } from '../../../../lib/record-revision';
import { isEnquiryId } from '../../../../lib/studio';
import { systemClient } from '../../../../lib/supabase';

export async function decideSourcingItem(form: FormData) {
  const token = String(form.get('token') ?? '').trim();
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) redirect('/');

  const item = String(form.get('item') ?? '').trim();
  const decision = String(form.get('decision') ?? '').trim();
  const name = String(form.get('name') ?? '').trim().slice(0, 120);
  const note = String(form.get('note') ?? '').trim().slice(0, 500);
  const path = `/sourcing/share/${token}`;
  const revision = formRevision(form.get('revision'));
  if (revision === null) redirect(`${path}?notice=unavailable`);

  if (!workerConfigured() || !isEnquiryId(item) || !['approved', 'declined'].includes(decision) || !name) {
    redirect(`${path}?notice=invalid`);
  }

  const { data, error } = await systemClient().rpc('studio_sourcing_decide', {
    link_hash: createHash('sha256').update(token).digest('hex'),
    item,
    decision,
    client_name: name,
    client_message: note || null,
    expected_revision: revision
  });
  revalidatePath(path);
  redirect(`${path}?notice=${!error && data ? decision : 'unavailable'}`);
}
