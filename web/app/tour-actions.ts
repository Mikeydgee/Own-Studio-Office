'use server';

import { revalidatePath } from 'next/cache';
import { requireMember } from '../lib/access';

/** Save that the signed-in member finished, skipped or closed the first-login tour. */
export async function markTourSeen() {
  const { db } = await requireMember();
  let ok = false;
  try {
    const { error } = await db.rpc('studio_member_mark_tour_seen');
    ok = !error;
  } catch {
    ok = false;
  }
  if (ok) revalidatePath('/', 'layout');
  return ok;
}
