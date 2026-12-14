export function sampleEnabled(environment: string | undefined, enabled: string | undefined, authConfigured: boolean) {
  return environment === 'development' && enabled === 'true' && !authConfigured;
}

export function pagePolicy(nonce: string, development: boolean, storageOrigin?: string) {
  // Chat attachments upload straight to the private bucket with a short-lived
  // signed URL, then preview through a signed image URL. Allow only that host.
  const storage = storageOrigin && /^https:\/\/[a-z0-9.-]+$/i.test(storageOrigin) ? ` ${storageOrigin}` : '';
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob:${storage}`,
    "font-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
    `connect-src 'self'${development ? ' ws: wss:' : ''}${storage}`,
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'"
  ].join('; ');
}
