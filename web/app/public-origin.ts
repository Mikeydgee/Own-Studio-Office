/** The live Desk origin when STUDIO_DESK_URL is not set. */
export const defaultPublicOrigin = 'https://own-studio-desk.vercel.app';

/**
 * Absolute HTTPS origin for robots.txt, sitemap.xml and public page metadata
 * (GR-01). STUDIO_DESK_URL wins when it is a bare HTTPS origin.
 */
export function publicSiteOrigin(configured: string | undefined = process.env.STUDIO_DESK_URL): string {
  const value = configured?.trim();
  if (value) {
    try {
      const url = new URL(value);
      if (url.protocol === 'https:' && !url.username && !url.password
        && url.pathname === '/' && !url.search && !url.hash) {
        return url.origin;
      }
    } catch { /* Use the live Desk origin. */ }
  }
  return defaultPublicOrigin;
}
