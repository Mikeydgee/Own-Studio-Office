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

export const config = { matcher: ['/', '/sign-in', '/mfa', '/office', '/enquiries', '/projects/:path*', '/own.site', '/integrations', '/preview', '/client/:path*'] };
