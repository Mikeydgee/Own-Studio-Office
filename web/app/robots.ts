import type { MetadataRoute } from 'next';
import { publicSiteOrigin } from './public-origin.ts';

export const dynamic = 'force-dynamic';

/**
 * GR-01: only the public /book and /answers pages may be crawled. Every
 * private, sign-in, client, token and API route stays disallowed.
 */
export default function robots(): MetadataRoute.Robots {
  const origin = publicSiteOrigin();
  return {
    rules: [{
      userAgent: '*',
      allow: ['/book', '/answers'],
      disallow: '/'
    }],
    sitemap: `${origin}/sitemap.xml`,
    host: origin
  };
}
