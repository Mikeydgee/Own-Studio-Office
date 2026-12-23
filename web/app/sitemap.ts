import type { MetadataRoute } from 'next';
import { publicSiteOrigin } from './public-origin.ts';

export const dynamic = 'force-dynamic';

/** GR-01: only the two public pages appear in the sitemap. */
export default function sitemap(): MetadataRoute.Sitemap {
  const origin = publicSiteOrigin();
  return [
    { url: `${origin}/book`, changeFrequency: 'monthly', priority: 0.8 },
    { url: `${origin}/answers`, changeFrequency: 'weekly', priority: 0.6 }
  ];
}
