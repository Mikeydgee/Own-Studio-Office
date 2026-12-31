'use server';

import { createHash, randomBytes } from 'node:crypto';
import { requireMember } from '../../lib/access';
import { isEnquiryId } from '../../lib/studio';

interface LinkState { message?: string; path?: string }

export async function changeClientLink(_: LinkState, form: FormData): Promise<LinkState> {
  const { db, owner } = await requireMember();
  const id = form.get('project');
  if (!owner || !isEnquiryId(id)) return { message: 'The studio owner manages client links.' };
  if (form.get('operation') === 'revoke') {
    // Keep the row for the audit trail. Every token read refuses a revoked link.
    const { error } = await db.from('studio_client_links')
      .update({ revoked_at: new Date().toISOString() }).eq('project_id', id);
    return { message: error ? 'The link could not be revoked.' : 'Client link revoked.' };
  }
  const nextStep = String(form.get('step') ?? '').trim();
  if (!nextStep || nextStep.length > 300 || form.get('operation') !== 'publish') return { message: 'Enter the client-facing next step.' };
  const token = randomBytes(32).toString('base64url');
  const { error } = await db.from('studio_client_links').upsert({ project_id: id, next_step: nextStep,
    token_hash: createHash('sha256').update(token).digest('hex'),
    expires_at: new Date(Date.now() + 30 * 86400_000).toISOString(), revoked_at: null });
  return error ? { message: 'The link could not be created.' } : { message: 'Client link created for 30 days.', path: `/client/${token}` };
}
