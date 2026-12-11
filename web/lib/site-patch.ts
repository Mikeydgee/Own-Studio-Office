import type { SiteCheck } from './site-suggestions.ts';

const headers = {
  security_nosniff: ['X-Content-Type-Options', 'nosniff'],
  security_referrer: ['Referrer-Policy', 'strict-origin-when-cross-origin']
} as const;

export function canPrepareSitePatch(code: SiteCheck): code is keyof typeof headers {
  return Object.hasOwn(headers, code);
}

export function prepareSitePatch(code: keyof typeof headers, source: string) {
  const [key, value] = headers[code];
  if (source.toLowerCase().includes(key.toLowerCase())) return null;
  const blocks = [...source.matchAll(/\basync headers\(\)\s*\{\s*return\s*\[/g)];
  if (blocks.length !== 1) return null;
  return source.replace(blocks[0][0], `$&\n      { source: "/:path*", headers: [{ key: "${key}", value: "${value}" }] },`);
}
