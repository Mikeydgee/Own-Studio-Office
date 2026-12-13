'use server';

import { revalidatePath } from 'next/cache';
import { requireMember } from '../../lib/access';
import { isEnquiryId } from '../../lib/studio';

export async function clearOwnerAlert(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) return;
  const alert = String(form.get('alert') ?? '');
  if (!isEnquiryId(alert)) return;
  await db.rpc('studio_clear_owner_alert', { alert_id: alert });
  revalidatePath('/', 'layout');
}

export async function clearOwnerAlerts() {
  const { db, owner } = await requireMember();
  if (!owner) return;
  await db.rpc('studio_clear_owner_alerts');
  revalidatePath('/', 'layout');
}
