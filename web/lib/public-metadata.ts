import type { Metadata, MetadataRoute } from 'next';

// Crawl policy: private workspace, account, client and capability routes stay
// noindex (root metadata plus the scoped X-Robots-Tag header). The three public
// pages below are indexable and listed in the sitemap. See docs/crawl-policy.md.

export const PUBLIC_BASE_FALLBACK = 'https://own-studio-desk.vercel.app';

export const PUBLIC_PAGES = {
  book: {
    path: '/book',
    title: 'Book a visit — Own. Interior Design',
    description: 'Request a consultation or a site visit with Own. Interior Design in Nottingham. Tell the studio about your space and wait for confirmation.'
  },
  answers: {
    path: '/answers',
    title: 'Your questions, answered — Own. Interior Design',
    description: 'Straight answers about working with Own. Interior Design: services, fees, timing, visits and aftercare.'
  },
  privacy: {
    path: '/privacy',
    title: 'Privacy notice — Own. Interior Design',
    description: 'How Own. Interior Design uses the details you share when you request a visit, and how to ask about them.'
  }
} as const;

export type PublicPage = keyof typeof PUBLIC_PAGES;

/** Paths that must stay out of search indexes. */
export const PRIVATE_ROBOTS_PATHS = [
  '/api/', '/accounts', '/client', '/booking', '/sourcing', '/sign-in', '/client/sign-in',
  '/mfa', '/security', '/'
] as const;

export function publicBaseUrl(raw = process.env.STUDIO_DESK_URL): URL {
  const value = (raw ?? '').trim();
  if (value) {
    try {
      const url = new URL(value);
      if (url.protocol === 'https:' && !url.username && !url.password) return new URL(`${url.origin}/`);
    } catch {
      // fall through to the documented fallback
    }
  }
  return new URL(PUBLIC_BASE_FALLBACK);
}

export function isIndexablePublicPath(pathname: string): boolean {
  const clean = pathname.split('?')[0].split('#')[0];
  return (Object.values(PUBLIC_PAGES) as Array<{ path: string }>).some((page) => page.path === clean);
}

export function publicPageMetadata(page: PublicPage, base: URL = publicBaseUrl()): Metadata {
  const entry = PUBLIC_PAGES[page];
  const url = new URL(entry.path, base).toString();
  return {
    metadataBase: base,
    title: entry.title,
    description: entry.description,
    robots: { index: true, follow: true },
    alternates: { canonical: url },
    openGraph: {
      title: entry.title, description: entry.description, url,
      siteName: 'Own. Interior Design', locale: 'en_GB', type: 'website'
    },
    twitter: { card: 'summary', title: entry.title, description: entry.description }
  };
}

export function robotsPolicy(base: URL = publicBaseUrl()): MetadataRoute.Robots {
  const origin = base.origin;
  return {
    rules: {
      userAgent: '*',
      allow: Object.values(PUBLIC_PAGES).map((page) => page.path),
      disallow: [...PRIVATE_ROBOTS_PATHS]
    },
    sitemap: `${origin}/sitemap.xml`,
    host: origin
  };
}

export function sitemapEntries(base: URL = publicBaseUrl()): MetadataRoute.Sitemap {
  return Object.values(PUBLIC_PAGES).map((page) => ({
    url: new URL(page.path, base).toString(),
    changeFrequency: 'monthly' as const,
    priority: page.path === '/book' ? 0.8 : page.path === '/answers' ? 0.7 : 0.3
  }));
}
