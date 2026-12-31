import type { NextConfig } from 'next';

const fixtureTsConfig = process.env.STUDIO_TEST_NEXT_TSCONFIG ?? '';
const fixtureDist = process.env.NEXT_DIST_DIR ?? '';

const config: NextConfig = {
  poweredByHeader: false,
  // Browser tests run two dev servers side by side, each with its own output folder.
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
  // A loopback browser fixture may have its own generated types. Next writes
  // those includes to the fixture config, never to the tracked app config.
  ...(process.env.NODE_ENV === 'development'
    && /^\.next\/(?:e2e-auth|e2e-demo|signed-in-fixture)$/.test(fixtureDist)
    && /^\.e2e-tsconfig-[a-f0-9-]{36}\.json$/.test(fixtureTsConfig)
    ? { typescript: { tsconfigPath: fixtureTsConfig } } : {}),
  // Next's dev client only hydrates on an allowed origin. The preview host and
  // the loopback host are both used to open this app during development.
  allowedDevOrigins: ['127.0.0.1', '*.freebuff.site', '*.agent37.app'],
  turbopack: { root: process.cwd() },
  experimental: { serverActions: { bodySizeLimit: '10mb' } },
  outputFileTracingRoot: process.cwd(),
  outputFileTracingIncludes: {
    '/templates/fill/*': ['brand/emails/templates/*.txt', 'brand/documents/PDF/*.pdf', 'brand/documents/Desk/R.ttf'],
    '/client/projects/*/handover/*': ['brand/documents/Desk/R.ttf', 'brand/documents/PDF/21-project_handover.pdf'],
    '/templates/library': ['brand/documents/Desk/R.ttf', 'brand/documents/PDF/*.pdf', 'brand/emails/templates/*.html', 'brand/emails/examples/*.json']
  },
  async headers() {
    const securityHeaders = [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Referrer-Policy', value: 'no-referrer' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), publickey-credentials-get=(self), publickey-credentials-create=(self)' },
      { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
      { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
      { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' }
    ];
    return [
      {
        // GR-01: every route is noindex except the two public pages and the
        // crawl files. /booking is private and must still match this rule.
        source: '/((?!book(?:/|$)|answers(?:/|$)|robots\\.txt$|sitemap\\.xml$).*)',
        headers: [...securityHeaders, { key: 'X-Robots-Tag', value: 'noindex, nofollow' }]
      },
      {
        source: '/(book|answers|robots\\.txt|sitemap\\.xml)',
        headers: securityHeaders
      }
    ];
  }
};

export default config;
