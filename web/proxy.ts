import { randomBytes } from 'node:crypto';
import { createServerClient } from '@supabase/ssr';
import { NextRequest, NextResponse } from 'next/server';
import { pagePolicy } from './lib/web-security';
import { studioSupabaseSettings } from './lib/config';

export async function proxy(request: NextRequest) {
  const nonce = randomBytes(16).toString('base64');
  const policy = pagePolicy(nonce, process.env.NODE_ENV === 'development');
  const headers = new Headers(request.headers);
  headers.set('content-security-policy', policy);
  // The preview forwarder sends the internal host in x-forwarded-host while
  // the browser Origin names the public preview host. Next rejects that
  // mismatch before a server action runs, so development POSTs use the
  // forwarded host as their origin. Production keeps the normal CSRF check.
  if (process.env.NODE_ENV === 'development' && request.method === 'POST') {
    const forwardedHost = headers.get('x-forwarded-host') || headers.get('host');
    if (forwardedHost) headers.set('origin', `http://${forwardedHost}`);
  }

  const next = () => {
    const response = NextResponse.next({ request: { headers } });
    response.headers.set('Content-Security-Policy', policy);
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  };
  let response = next();
  const { url, publishableKey: key } = studioSupabaseSettings();
  if (!url || !key || request.nextUrl.pathname.startsWith('/client/')) return response;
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

export const config = { matcher: ['/', '/sign-in', '/mfa', '/office', '/templates', '/enquiries', '/questions', '/follow-ups', '/answers', '/projects/:path*', '/sourcing', '/sourcing/:path*', '/book', '/bookings', '/bookings/:path*', '/booking/:path*', '/customers', '/own.site', '/integrations', '/preview', '/client/:path*'] };
