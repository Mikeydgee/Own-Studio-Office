import { cookies } from 'next/headers';
import { requireMember } from '../../../../lib/access';
import { importSupabaseKeys, supabaseOAuthConfig } from '../../../../lib/supabase-oauth';
import { checkOAuthState, oauthStateCookie } from '../../../../lib/supabase-oauth-state';

export const dynamic = 'force-dynamic';

function finish(status: string) {
  return new Response(null, { status: 303, headers: {
    Location: `/integrations?supabase=${status}`, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer'
  } });
}

export async function GET(request: Request) {
  if (request.method !== 'GET') return new Response(null, { status: 405 });
  const { owner, uid, sessionId } = await requireMember();
  if (!owner || !sessionId) return finish('state');
  const config = supabaseOAuthConfig();
  const url = new URL(request.url);
  if (!config || url.origin !== new URL(config.redirectUri).origin) return finish('setup');

  const jar = await cookies();
  const pending = jar.get(oauthStateCookie)?.value;
  jar.set(oauthStateCookie, '', { secure: true, httpOnly: true, sameSite: 'lax', path: '/', maxAge: 0 });
  const state = url.searchParams.getAll('state');
  const code = url.searchParams.getAll('code');
  const verifier = state.length === 1 ? checkOAuthState(pending, state[0], uid, sessionId, config.projectRef, config.secret) : null;
  if (!verifier) return finish('state');
  if (url.searchParams.get('error') === 'access_denied') return finish('cancelled');
  if (code.length !== 1 || !code[0] || code[0].length > 1024) return finish('exchange');

  try {
    const status = await importSupabaseKeys(config, code[0], verifier);
    if (status === 'saved' || status === 'partial') console.info('Studio Desk Supabase OAuth import', { actor: uid, outcome: status });
    return finish(status);
  } catch {
    return finish('save');
  }
}
