export const siteOrigin = 'https://www.own-id.co.uk';

export const siteChecks = {
  security_nosniff: { category: 'Security', title: 'Set the content type protection header', action: 'Set X-Content-Type-Options to nosniff on website responses.' },
  security_referrer: { category: 'Security', title: 'Set an explicit referrer policy', action: 'Set Referrer-Policy to strict-origin-when-cross-origin to limit what external sites receive.' },
  security_hsts: { category: 'Security', title: 'Review HTTPS enforcement', action: 'Check the HTTPS configuration and confirm the intended Strict-Transport-Security policy for the domain.' },
  seo_title: { category: 'SEO', title: 'Give the homepage a search title', action: 'Add a concise title that describes Own. and its interior design services.' },
  seo_description: { category: 'SEO', title: 'Add a homepage search description', action: 'Write a short description that tells prospective clients what Own. offers and where it works.' },
  seo_canonical: { category: 'SEO', title: 'Check the homepage canonical URL', action: 'Set the canonical homepage URL to the intended public website address.' },
  seo_robots: { category: 'SEO', title: 'Review the robots file', action: 'Check that robots.txt publishes crawl instructions for the public marketing site.' },
  seo_sitemap: { category: 'SEO', title: 'Publish a readable public sitemap', action: 'List the intended public marketing pages in a valid sitemap and reference it from robots.txt.' },
  seo_noindex: { category: 'SEO', title: 'Allow search engines to index the homepage', action: 'Remove the noindex robots meta tag or X-Robots-Tag header from the public homepage.' },
  seo_robots_blocked: { category: 'SEO', title: 'Stop blocking the whole site in robots.txt', action: 'Remove the Disallow: / rule so search engines can crawl the public pages.' },
  seo_robots_sitemap: { category: 'SEO', title: 'Reference the sitemap in robots.txt', action: 'Add an absolute Sitemap: line to robots.txt that points at the public sitemap.' },
  seo_sitemap_urls: { category: 'SEO', title: 'Use valid public URLs in the sitemap', action: 'List absolute https URLs on the Own. website in the sitemap, with no query strings.' },
  seo_service_crawl: { category: 'SEO', title: 'Make a service page easy to crawl', action: 'Link a public service page from the homepage and make sure it loads without a noindex tag.' },
  seo_local_business: { category: 'SEO', title: 'Add LocalBusiness structured data', action: 'Add valid JSON-LD with LocalBusiness or ProfessionalService details for the studio.' },
  customer_viewport: { category: 'Customer experience', title: 'Check the homepage on phones', action: 'Set a responsive viewport and test enquiry and navigation controls on a narrow screen.' },
  customer_alt: { category: 'Customer experience', title: 'Review images missing alt attributes', action: 'Describe images that carry information. Mark decorative images with empty alt attributes.' },
  customer_language: { category: 'Customer experience', title: 'Set the homepage language', action: 'Set the page language so assistive technology can read the homepage correctly.' }
} as const;

export type SiteCheck = keyof typeof siteChecks;
export type SiteSuggestion = {
  code: SiteCheck;
  evidence: string;
  present: boolean;
  state: 'new' | 'held' | 'dismissed' | 'requested' | 'previewing' | 'ready' | 'approved';
  requested_by: string | null;
  work_id: string | null;
  task_id: string | null;
  pull_number: number | null;
  preview_repo: string | null;
  preview_base: string | null;
  preview_project: string | null;
  preview_branch: string | null;
  preview_sha: string | null;
  preview_url: string | null;
};

export function safePreviewUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const host = value.replace(/^https:\/\//, '');
  return /^[a-z0-9-]+\.vercel\.app$/.test(host) ? `https://${host}` : null;
}
