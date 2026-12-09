import 'server-only';
import { studioSupabaseSettings } from './config.ts';
import { integrationSettings, supabaseOrigin } from './integration-settings.ts';
import { oauthCallbackPath, permitsProjectKeyRead } from './supabase-oauth-state.ts';
import { writeSettings } from './vercel-integration-settings.ts';

export function supabaseOAuthRedirectUri() {
  const domain = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  if (process.env.VERCEL !== '1' || process.env.VERCEL_ENV !== 'production' ||
      (process.env.VERCEL_TARGET_ENV && process.env.VERCEL_TARGET_ENV !== 'production') || !domain || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain)) return null;
  return `https://${domain.toLowerCase()}${oauthCallbackPath}`;
}

export function supabaseOAuthConfig() {
  const redirectUri = supabaseOAuthRedirectUri();
  const project = supabaseOrigin(studioSupabaseSettings().url ?? '');
  const clientId = process.env.STUDIO_SUPABASE_OAUTH_CLIENT_ID;
  const secret = process.env.STUDIO_SUPABASE_OAUTH_CLIENT_SECRET;
  if (!redirectUri || !project || !clientId || !secret ||
      !integrationSettings.supabaseOAuth[0].parse(clientId) || !integrationSettings.supabaseOAuth[1].parse(secret)) return null;
  return { clientId, secret, redirectUri, projectRef: new URL(project).hostname.split('.')[0] };
}

interface ProjectKey {
  id?: string;
  name?: string;
  type?: string;
  api_key?: string;
  revoked?: boolean;
  revoked_at?: string | null;
}

function projectKey(keys: ProjectKey[], type: 'secret' | 'publishable') {
  const active = keys.filter(({ id, type: keyType, revoked, revoked_at }) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id) && keyType === type && !revoked && !revoked_at);
  return active.find((key) => key.name === 'studio-desk') ?? active.find((key) => key.name === 'default') ?? active[0];
}

export async function importSupabaseKeys(config: NonNullable<ReturnType<typeof supabaseOAuthConfig>>, code: string, verifier: string) {
  const tokenResponse = await fetch('https://api.supabase.com/v1/oauth/token', {
    method: 'POST', headers: { Authorization: `Basic ${Buffer.from(`${config.clientId}:${config.secret}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: config.redirectUri }),
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000)
  });
  if (!tokenResponse.ok) return 'exchange';
  const tokens = await tokenResponse.json() as { access_token?: string; scope?: unknown; project_refs?: unknown };
  if (!tokens.access_token || !permitsProjectKeyRead(tokens, config.projectRef)) return 'scope';

  const endpoint = `https://api.supabase.com/v1/projects/${config.projectRef}/api-keys`;
  const options = () => ({ headers: { Authorization: `Bearer ${tokens.access_token}`, Accept: 'application/json' },
    cache: 'no-store' as const, redirect: 'error' as const, signal: AbortSignal.timeout(8000) });
  const listed = await fetch(`${endpoint}?reveal=false`, options());
  if (!listed.ok) return 'keys';
  const keys = await listed.json() as ProjectKey[];
  if (!Array.isArray(keys)) return 'keys';
  const publishable = projectKey(keys, 'publishable');
  const secret = projectKey(keys, 'secret');
  if (!publishable?.id || !secret?.id) return 'keys';

  const selected = await Promise.all([publishable, secret].map(async (key) => {
    const response = await fetch(`${endpoint}/${encodeURIComponent(key.id!)}?reveal=true`, options());
    if (!response.ok) return undefined;
    const revealed = await response.json() as ProjectKey;
    return typeof revealed.api_key === 'string' ? revealed.api_key : undefined;
  }));
  const values = integrationSettings.supabase.slice(1).flatMap((field, i) => {
    const value = selected[i];
    return value && value.length <= field.maxLength && field.parse(value) ? [{ field, value }] : [];
  });
  if (values.length !== 2) return 'keys';
  const saved = await writeSettings(values, false, true);
  if (saved.saved?.length === 1) return 'partial';
  return saved.saved?.length === 2 ? 'saved' : 'save';
}
