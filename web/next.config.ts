import type { NextConfig } from 'next';

const config: NextConfig = {
  poweredByHeader: false,
  // Next's dev client only hydrates on an allowed origin. The preview host and
  // the loopback host are both used to open this app during development.
  allowedDevOrigins: ['127.0.0.1', '*.freebuff.site', '*.agent37.app'],
  turbopack: { root: process.cwd() },
  experimental: { serverActions: { bodySizeLimit: '10mb' } },
  outputFileTracingRoot: process.cwd(),
  outputFileTracingIncludes: {
    '/templates/fill/*': ['brand/emails/templates/*.txt', 'brand/documents/PDF/*.pdf', 'brand/documents/Desk/R.ttf'],
    '/templates/library': ['brand/documents/Desk/R.ttf', 'brand/documents/PDF/*.pdf', 'brand/emails/templates/*.html', 'brand/emails/examples/*.json']
  },
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Referrer-Policy', value: 'no-referrer' },
        { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        { key: 'Strict-Transport-Security', value: 'max-age=31536000' }
      ]
    }];
  }
};

export default config;
