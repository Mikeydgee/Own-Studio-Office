'use server';

import { createHash, randomBytes } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { requireMember } from '../../lib/access';
import { isEnquiryId } from '../../lib/studio';

interface LinkState { message?: string; path?: string; error?: boolean }

export async function changeClientLink(_: LinkState, form: FormData): Promise<LinkState> {
  const { db, owner } = await requireMember();
  const id = form.get('project');
  if (!owner || !isEnquiryId(id)) return { message: 'The studio owner manages client links.', error: true };
  revalidatePath(`/projects/${id}`);
  revalidatePath('/projects');
  if (form.get('operation') === 'revoke') {
    // Keep the row for the audit trail. Every token read refuses a revoked link.
    const { error } = await db.from('studio_client_links')
      .update({ revoked_at: new Date().toISOString() }).eq('project_id', id);
    return error ? { message: 'The link could not be revoked.', error: true }
      : { message: 'Client link revoked. The old URL stops working.' };
  }
  const nextStep = String(form.get('step') ?? '').trim();
  if (!nextStep || nextStep.length > 300 || form.get('operation') !== 'publish') {
    return { message: 'Enter the client-facing next step (up to 300 characters).', error: true };
  }
  const token = randomBytes(32).toString('base64url');
  const { error } = await db.from('studio_client_links').upsert({ project_id: id, next_step: nextStep,
    token_hash: createHash('sha256').update(token).digest('hex'),
    expires_at: new Date(Date.now() + 30 * 86400_000).toISOString(), revoked_at: null });
  return error ? { message: 'The link could not be created.', error: true }
    : { message: 'Client link created for 30 days. Copy it now; the full link is shown only once.', path: `/client/${token}` };
}
