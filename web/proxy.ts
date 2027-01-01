import { randomBytes } from 'node:crypto';
import { createServerClient } from '@supabase/ssr';
import { NextRequest, NextResponse } from 'next/server';
import { pagePolicy } from './lib/web-security';
import { studioSupabaseSettings } from './lib/config';

function hostOf(value: string | null | undefined) {
  try { return value ? new URL(value).host : null; } catch { return null; }
}

export async function proxy(request: NextRequest) {
  const nonce = randomBytes(16).toString('base64');
  const { url: storageUrl, publishableKey } = studioSupabaseSettings();
  let storageOrigin: string | undefined;
  try { storageOrigin = storageUrl ? new URL(storageUrl).origin : undefined; } catch { storageOrigin = undefined; }
  const turnstile = Boolean(process.env.TURNSTILE_SECRET_KEY || process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);
  const policy = pagePolicy(nonce, process.env.NODE_ENV === 'development', storageOrigin, turnstile);
  const headers = new Headers(request.headers);
  headers.set('content-security-policy', policy);
  // Server Components read this to send a signed-out visitor back to the same page after sign-in.
  headers.set('x-studio-path', `${request.nextUrl.pathname}${request.nextUrl.search}`);
  // A forwarder can send the internal host in x-forwarded-host while the
  // browser Origin names the public host. Next rejects that mismatch before a
  // server action runs, so a proxied POST uses the forwarded host as its
  // origin. Development trusts the preview forwarder. Production rewrites only
  // when the Origin matches the configured public Desk address, so a
  // cross-site POST still fails the check.
  if (request.method === 'POST') {
    const forwardedHost = (headers.get('x-forwarded-host') || '').split(',')[0]?.trim() || headers.get('host');
    const originHost = hostOf(request.headers.get('origin'));
    const publicHost = hostOf(process.env.STUDIO_DESK_URL);
    const trusted = process.env.NODE_ENV === 'development' || Boolean(publicHost && publicHost === originHost);
    if (forwardedHost && trusted && originHost && originHost !== forwardedHost) {
      headers.set('origin', `http://${forwardedHost}`);
    }
  }

  const next = () => {
    const response = NextResponse.next({ request: { headers } });
    response.headers.set('Content-Security-Policy', policy);
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  };
  let response = next();
  const url = storageUrl;
  const key = publishableKey;
  const path = request.nextUrl.pathname;
  // The legacy bearer-link portal has no login; refresh only the new client session routes.
  const viewingClientSession = path === '/client/sign-in' || path === '/client/projects' || path.startsWith('/client/projects/');
  if (!url || !key || (path.startsWith('/client/') && !viewingClientSession)) return response;
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (updates) => {
        for (const { name, value } of updates) request.cookies.set(name, value);
        headers.set('cookie', request.cookies.toString());
        response = next();
        for (const { name, value, options } of updates) response.cookies.set(name, value, {
          ...options, httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production'
        });
      }
    }
  });
  await supabase.auth.getClaims();
  return response;
}

export const config = { matcher: ['/', '/sign-in', '/mfa', '/security', '/office', '/brief', '/finance', '/finance/:path*', '/growth', '/growth/:path*', '/search', '/records/:path*', '/knowledge', '/handoffs', '/templates', '/templates/library', '/templates/fill/:path*', '/enquiries', '/questions', '/follow-ups', '/follow-ups/:path*', '/answers', '/projects/:path*', '/sourcing', '/sourcing/:path*', '/book', '/bookings', '/bookings/:path*', '/booking/:path*', '/customers', '/customers/:path*', '/own.site', '/integrations', '/integrations/:path*', '/accounts', '/work/:path*', '/ask', '/preview', '/approvals', '/team', '/channels', '/studio/:path*', '/client/:path*', '/api/files/:path*', '/api/quotes/:path*', '/api/documents/:path*', '/api/export'] };
