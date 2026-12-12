'use server';

import { revalidatePath } from 'next/cache';
import { requireMember } from '../../lib/access';
import { isApiScope, API_TOKEN_PATTERN } from '../../lib/api-tokens';
import { isEnquiryId } from '../../lib/studio';

export type ApiTokenFormState = {
  status?: 'error' | 'created';
  message?: string;
  token?: string;
  tokenId?: string;
};

export async function createApiToken(
  _state: ApiTokenFormState,
  form: FormData
): Promise<ApiTokenFormState> {
  const { db, owner } = await requireMember();
  if (!owner) return { status: 'error', message: 'Only the studio owner can create API tokens.' };
  const name = String(form.get('name') ?? '').trim();
  const scopes = form.getAll('scopes').map(String);
  if (!name || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name)) {
    return { status: 'error', message: 'Enter a token name between 1 and 80 characters.' };
  }
  if (!scopes.length || new Set(scopes).size !== scopes.length || !scopes.every(isApiScope)) {
    return { status: 'error', message: 'Choose at least one valid scope.' };
  }

  const { data, error } = await db.rpc('studio_api_token_create', {
    p_name: name, p_scopes: scopes
  });
  const row = (data as { token_id: string; token: string }[] | null)?.[0];
  if (error || !row?.token || !API_TOKEN_PATTERN.test(row.token)) {
    return { status: 'error', message: 'The token could not be created. Check the migration and owner access.' };
  }
  revalidatePath('/integrations');
  return {
    status: 'created', tokenId: row.token_id, token: row.token,
    message: 'Token created. Copy it now. The Desk stores only a hash and cannot show it again.'
  };
}

export async function revokeApiToken(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) return;
  const id = String(form.get('token') ?? '');
  if (!isEnquiryId(id)) return;
  const { error } = await db.rpc('studio_api_token_revoke', { p_token: id });
  if (!error) revalidatePath('/integrations');
}
