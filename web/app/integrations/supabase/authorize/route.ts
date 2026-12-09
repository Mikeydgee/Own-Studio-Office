import { cookies } from 'next/headers';
import { requireMember } from '../../../../lib/access';
import { readSettingsStatus } from '../../../../lib/vercel-integration-settings';
import { supabaseOAuthConfig } from '../../../../lib/supabase-oauth';
import { authorizeSupabase, oauthLifetime, oauthStateCookie, startOAuthState } from '../../../../lib/supabase-oauth-state';

export const dynamic = 'force-dynamic';

function redirectTo(location: string) {
  return new Response(null, { status: 303, headers: { Location: location, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' } });
}

export async function GET(request: Request) {
  if (request.method !== 'GET') return new Response(null, { status: 405 });
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') return new Response(null, { status: 403 });
  const { owner, uid, sessionId } = await requireMember();
  if (!owner) return redirectTo('/?notice=denied');
  const config = supabaseOAuthConfig();
  if (!config || !sessionId || (await readSettingsStatus()).state !== 'ready') return redirectTo('/integrations?supabase=setup');
  if (new URL(request.url).origin !== new URL(config.redirectUri).origin) return redirectTo(new URL('/integrations', config.redirectUri).href);
  const pending = startOAuthState(uid, sessionId, config.projectRef, config.secret);
  const jar = await cookies();
  jar.set(oauthStateCookie, pending.cookie, { secure: true, httpOnly: true, sameSite: 'lax', path: '/', maxAge: oauthLifetime });
  return redirectTo(authorizeSupabase(config.clientId, config.redirectUri, config.projectRef, pending.state, pending.challenge).href);
}
