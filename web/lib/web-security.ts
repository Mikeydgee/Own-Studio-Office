/**
 * The sample workspace opens in local development without auth. It can also
 * open on a Vercel preview deployment when STUDIO_DEMO_ENABLED is true, so the
 * Daybook prototype can be reviewed without signing in. Production builds
 * never open it, and real auth always wins in development.
 */
export function sampleEnabled(
  environment: string | undefined, enabled: string | undefined, authConfigured: boolean,
  vercelEnv: string | undefined = process.env.VERCEL_ENV
) {
  if (environment === 'development') return enabled === 'true' && !authConfigured;
  return environment === 'production' && enabled === 'true' && vercelEnv === 'preview';
}

export function pagePolicy(nonce: string, development: boolean, storageOrigin?: string, turnstile = false) {
  // Chat attachments upload straight to the private bucket with a short-lived
  // signed URL, then preview through a signed image URL. Allow only that host.
  const storage = storageOrigin && /^https:\/\/[a-z0-9.-]+$/i.test(storageOrigin) ? ` ${storageOrigin}` : '';
  const challenge = turnstile ? ' https://challenges.cloudflare.com' : '';
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ''}${challenge}`,
    // Inline style props are still used in a few server-rendered views. A
    // nonce for styles is not practical there, so keep inline styles while
    // scripts stay nonce-only.
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob:${storage}`,
    "font-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
    `connect-src 'self'${development ? ' ws: wss:' : ''}${storage}${challenge}`,
    ...(turnstile ? ['frame-src https://challenges.cloudflare.com'] : []),
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'"
  ].join('; ');
}
