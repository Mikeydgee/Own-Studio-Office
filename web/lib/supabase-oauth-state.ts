import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const oauthCallbackPath = '/integrations/supabase/callback';
export const oauthStateCookie = '__Host-studio-supabase-oauth';
export const oauthLifetime = 600;

interface OAuthState {
  state: string;
  verifier: string;
  owner: string;
  sessionId: string;
  projectRef: string;
  expiresAt: number;
}

function signature(value: string, secret: string) {
  return createHmac('sha256', secret).update(`studio-supabase-oauth:${value}`).digest('base64url');
}

function same(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function startOAuthState(owner: string, sessionId: string, projectRef: string, secret: string, now = Date.now()) {
  const state: OAuthState = {
    state: randomBytes(32).toString('base64url'), verifier: randomBytes(32).toString('base64url'),
    owner, sessionId, projectRef, expiresAt: now + oauthLifetime * 1000
  };
  const encoded = Buffer.from(JSON.stringify(state)).toString('base64url');
  return { state: state.state, challenge: createHash('sha256').update(state.verifier).digest('base64url'), cookie: `${encoded}.${signature(encoded, secret)}` };
}

export function checkOAuthState(cookie: string | undefined, received: string | null, owner: string, sessionId: string,
  projectRef: string, secret: string, now = Date.now()): string | null {
  if (!cookie || cookie.length > 1600 || !received || !/^[A-Za-z0-9_-]{43}$/.test(received)) return null;
  const [encoded, signed, extra] = cookie.split('.');
  if (!encoded || !signed || extra !== undefined || !same(signed, signature(encoded, secret))) return null;
  try {
    const data = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as OAuthState;
    return data.owner === owner && data.sessionId === sessionId && data.projectRef === projectRef && data.expiresAt > now &&
      data.expiresAt <= now + oauthLifetime * 1000 && /^[A-Za-z0-9_-]{43}$/.test(data.verifier) && same(received, data.state) ? data.verifier : null;
  } catch {
    return null;
  }
}

export function authorizeSupabase(clientId: string, redirectUri: string, projectRef: string, state: string, challenge: string) {
  const url = new URL('https://api.supabase.com/v1/oauth/authorize');
  url.search = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code',
    project_ref: projectRef, state, code_challenge: challenge, code_challenge_method: 'S256' }).toString();
  return url;
}

export function permitsProjectKeyRead(grant: { project_refs?: unknown; scope?: unknown }, projectRef: string) {
  if (!Array.isArray(grant.project_refs) || grant.project_refs.length !== 1 || grant.project_refs[0] !== projectRef || typeof grant.scope !== 'string') return false;
  const scopes = new Set(grant.scope.split(/\s+/).filter(Boolean));
  return scopes.has('secrets:read') && [...scopes].every((scope) => scope === 'secrets:read' || scope === 'projects:read');
}
