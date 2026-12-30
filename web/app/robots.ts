import type { MetadataRoute } from 'next';
import { robotsPolicy } from '../lib/public-metadata';

export const dynamic = 'force-static';

export default function robots(): MetadataRoute.Robots {
  return robotsPolicy();
}
