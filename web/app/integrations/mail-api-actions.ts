'use server';

import { revalidatePath } from 'next/cache';
import { requireMember } from '../../lib/access';
import { API_TOKEN_PATTERN } from '../../lib/api-tokens';
import { isMailApiScope, MAIL_API_SCOPE_NAMES } from '../../lib/mail-api';
import { isEnquiryId } from '../../lib/studio';

export type MailTokenFormState = {
  status?: 'error' | 'created';
  message?: string;
  token?: string;
  tokenId?: string;
};

function readScopes(form: FormData): string[] | null {
  const scopes = [...new Set(form.getAll('scopes').map(String))];
  if (!scopes.length || scopes.length > MAIL_API_SCOPE_NAMES.length) return null;
  if (!scopes.every((scope) => isMailApiScope(scope))) return null;
  return scopes;
}

function readName(form: FormData): string | null {
  const name = String(form.get('name') ?? '').trim();
  if (!name || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name)) return null;
  return name;
}

export async function createMailApiToken(
  _state: MailTokenFormState,
  form: FormData
): Promise<MailTokenFormState> {
  const { db, owner } = await requireMember();
  if (!owner) return { status: 'error', message: 'Only the studio owner can create mail API tokens.' };
  const name = readName(form);
  const scopes = readScopes(form);
  if (!name) return { status: 'error', message: 'Enter a token name between 1 and 80 characters.' };
  if (!scopes) return { status: 'error', message: 'Choose mail:read, mail:retry or both.' };

  const { data, error } = await db.rpc('studio_api_token_create', { p_name: name, p_scopes: scopes });
  const row = (data as { token_id: string; token: string }[] | null)?.[0];
  if (error || !row?.token || !API_TOKEN_PATTERN.test(row.token)) {
    return { status: 'error', message: 'The token could not be created. Check the migration and owner access.' };
  }
  revalidatePath('/integrations');
  return {
    status: 'created', tokenId: row.token_id, token: row.token,
    message: 'Mail API token created. Copy it now. The Desk stores only a hash and cannot show it again.'
  };
}

export async function rotateMailApiToken(
  _state: MailTokenFormState,
  form: FormData
): Promise<MailTokenFormState> {
  const { db, owner } = await requireMember();
  if (!owner) return { status: 'error', message: 'Only the studio owner can rotate mail API tokens.' };
  const id = String(form.get('token') ?? '');
  if (!isEnquiryId(id)) return { status: 'error', message: 'That token was not found.' };
  const name = readName(form);
  const scopes = readScopes(form);
  if (!name) return { status: 'error', message: 'The token name is not valid.' };
  if (!scopes) return { status: 'error', message: 'Choose mail:read, mail:retry or both.' };

  const { data, error } = await db.rpc('studio_api_token_create', { p_name: name, p_scopes: scopes });
  const row = (data as { token_id: string; token: string }[] | null)?.[0];
  if (error || !row?.token || !API_TOKEN_PATTERN.test(row.token)) {
    return { status: 'error', message: 'The replacement token could not be created. The old token is unchanged.' };
  }
  const { data: revoked, error: revokeError } = await db.rpc('studio_api_token_revoke', { p_token: id });
  if (revokeError || revoked !== true) {
    await db.rpc('studio_api_token_revoke', { p_token: row.token_id });
    return { status: 'error', message: 'The old token could not be revoked. Nothing changed.' };
  }
  revalidatePath('/integrations');
  return {
    status: 'created', tokenId: row.token_id, token: row.token,
    message: 'Token rotated. Copy the new token now. The old token stops working at once.'
  };
}

export async function revokeMailApiToken(form: FormData) {
  const { db, owner } = await requireMember();
  if (!owner) return;
  const id = String(form.get('token') ?? '');
  if (!isEnquiryId(id)) return;
  const { error } = await db.rpc('studio_api_token_revoke', { p_token: id });
  if (!error) revalidatePath('/integrations');
}
