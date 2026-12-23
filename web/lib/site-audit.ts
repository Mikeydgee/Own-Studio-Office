import { DomUtils, parseDocument } from 'htmlparser2';
import { siteOrigin, type SiteCheck } from './site-suggestions.ts';

const origins = new Set([siteOrigin, 'https://own-id.co.uk']);

export function publicSiteUrl(value: string) {
  try {
    const url = new URL(value);
    return origins.has(url.origin) && !url.username && !url.password && !url.search && !url.hash ? url : null;
  } catch {
    return null;
  }
}

const localBusinessTypes = new Set([
  'LocalBusiness', 'ProfessionalService', 'HomeAndConstructionBusiness', 'GeneralContractor',
  'HousePainter', 'Plumber', 'Electrician', 'HVACBusiness', 'Locksmith', 'MovingCompany',
  'RoofingContractor', 'Store'
]);

function collectTypes(value: unknown, types: string[]) {
  if (Array.isArray(value)) { for (const item of value) collectTypes(item, types); return; }
  if (!value || typeof value !== 'object') return;
  const row = value as Record<string, unknown>;
  const type = row['@type'];
  if (typeof type === 'string') types.push(type);
  else if (Array.isArray(type)) for (const item of type) if (typeof item === 'string') types.push(item);
  if (row['@graph']) collectTypes(row['@graph'], types);
}

/** True when the HTML has parseable JSON-LD with a LocalBusiness type (or a known subtype). */
export function hasLocalBusinessJsonLd(html: string): boolean {
  const nodes = parseDocument(html).children;
  const scripts = DomUtils.getElementsByTagName('script', nodes);
  for (const script of scripts) {
    const type = (script.attribs.type ?? '').split(';')[0].trim().toLowerCase();
    if (type !== 'application/ld+json') continue;
    try {
      const types: string[] = [];
      collectTypes(JSON.parse(DomUtils.textContent(script)), types);
      if (types.some((item) => localBusinessTypes.has(item) || item.endsWith('Business'))) return true;
    } catch {
      // Invalid JSON-LD does not count as valid structured data.
    }
  }
  return false;
}

function robotsNoindex(headers: Headers, html?: string): boolean {
  if ((headers.get('x-robots-tag') ?? '').toLowerCase().includes('noindex')) return true;
  if (!html) return false;
  const nodes = parseDocument(html).children;
  const metas = DomUtils.getElementsByTagName('meta', nodes);
  return metas.some(({ attribs }) => (attribs.name ?? '').toLowerCase() === 'robots'
    && (attribs.content ?? '').toLowerCase().includes('noindex'));
}

export function inspectHomepage(html: string, headers: Headers) {
  const nodes = parseDocument(html).children;
  const tags = (name: string) => DomUtils.getElementsByTagName(name, nodes);
  const meta = (name: string) => tags('meta').find(({ attribs }) => attribs.name?.toLowerCase() === name)?.attribs.content?.trim();
  const canonical = tags('link').find(({ attribs }) => attribs.rel?.toLowerCase().split(/\s+/).includes('canonical'))?.attribs.href;
  const alt = tags('img').filter(({ attribs }) => !Object.hasOwn(attribs, 'alt')).length;
  const findings: Partial<Record<SiteCheck, string>> = {};
  if (headers.get('x-content-type-options')?.trim().toLowerCase() !== 'nosniff') findings.security_nosniff = 'The public homepage response does not set X-Content-Type-Options to nosniff.';
  if (!headers.get('referrer-policy')) findings.security_referrer = 'The public homepage response has no explicit Referrer-Policy header.';
  if (!headers.get('strict-transport-security')) findings.security_hsts = 'The public HTTPS homepage response has no Strict-Transport-Security header.';
  if (!tags('title').some((tag) => DomUtils.textContent(tag).trim())) findings.seo_title = 'The homepage HTML has no populated title element.';
  if (!meta('description')) findings.seo_description = 'The homepage HTML has no populated meta description.';
  if (!canonical || publicSiteUrl(canonical)?.pathname !== '/') findings.seo_canonical = 'The homepage has no canonical link to an Own. homepage URL.';
  if (!meta('viewport')) findings.customer_viewport = 'The homepage HTML has no viewport meta tag.';
  if (alt) findings.customer_alt = `${alt} homepage image${alt === 1 ? ' is' : 's are'} missing an alt attribute.`;
  if (!tags('html').some(({ attribs }) => attribs.lang?.trim())) findings.customer_language = 'The homepage HTML element has no language attribute.';
  if (robotsNoindex(headers, html)) findings.seo_noindex = 'The homepage tells search engines not to index it.';
  if (!hasLocalBusinessJsonLd(html)) findings.seo_local_business = 'The homepage has no valid LocalBusiness structured data (JSON-LD).';
  return findings;
}

/** Check robots.txt for a crawl block, a missing group and a Sitemap line. */
export function inspectRobots(text: string): Partial<Record<SiteCheck, string>> {
  const findings: Partial<Record<SiteCheck, string>> = {};
  if (!/^\s*user-agent\s*:/im.test(text)) findings.seo_robots = 'The public robots.txt response had no User-agent rule.';
  if (/^\s*disallow\s*:\s*\/\s*(?:#.*)?$/im.test(text)) {
    findings.seo_robots_blocked = 'robots.txt disallows the whole site with Disallow: /.';
  }
  if (!/^\s*sitemap\s*:\s*https?:\/\/\S+/im.test(text)) {
    findings.seo_robots_sitemap = 'robots.txt has no absolute Sitemap: line.';
  }
  return findings;
}

/** Check that the sitemap has a valid root element and public Own. URLs. */
export function inspectSitemap(text: string): Partial<Record<SiteCheck, string>> {
  const findings: Partial<Record<SiteCheck, string>> = {};
  const root = /<(urlset|sitemapindex)\b/i.test(text);
  if (!root) {
    findings.seo_sitemap = 'The public sitemap.xml response did not contain a urlset or sitemapindex.';
    return findings;
  }
  const locations = [...text.matchAll(/<loc>\s*([\s\S]*?)\s*<\/loc>/gi)].map((match) => match[1].trim());
  if (!locations.length || locations.some((loc) => !publicSiteUrl(loc))) {
    findings.seo_sitemap_urls = 'The sitemap has no valid absolute Own. URLs.';
  }
  return findings;
}

/** Check that a linked public service page loads as indexable HTML. */
export function inspectServicePage(input: { status: number; html: string | null; headers: Headers }): Partial<Record<SiteCheck, string>> {
  const findings: Partial<Record<SiteCheck, string>> = {};
  const html = input.html ?? '';
  const title = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.trim();
  if (input.status < 200 || input.status >= 300 || !input.html || !title) {
    findings.seo_service_crawl = 'A public service page linked from the homepage could not be reached as HTML.';
  } else if (robotsNoindex(input.headers, html)) {
    findings.seo_service_crawl = 'A public service page linked from the homepage is marked noindex.';
  }
  return findings;
}

/** Pick a public service page path from the homepage links. */
export function servicePagePath(html: string): string | null {
  const nodes = parseDocument(html).children;
  const links = DomUtils.getElementsByTagName('a', nodes);
  const candidates: string[] = [];
  for (const link of links) {
    const href = (link.attribs.href ?? '').trim();
    if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) continue;
    let url: URL;
    try { url = new URL(href, siteOrigin); } catch { continue; }
    if (!origins.has(url.origin) || url.search || url.hash) continue;
    const path = url.pathname.replace(/\/+$/, '') || '/';
    if (path === '/' || path.startsWith('/legal/') || path === '/contact' || path === '/about') continue;
    if (!candidates.includes(path)) candidates.push(path);
  }
  const serviceLike = /service|residential|commercial|edesign|interior|design/i;
  return candidates.find((path) => serviceLike.test(path)) ?? candidates[0] ?? null;
}

async function publicPage(path: string, contentLimit: number) {
  let url = new URL(path, siteOrigin);
  const signal = AbortSignal.timeout(7500);
  for (let hop = 0; hop < 3; hop += 1) {
    const response = await fetch(url, { cache: 'no-store', redirect: 'manual', signal,
      headers: { 'User-Agent': 'OwnStudioDesk/1.0 public site checks' } });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      const location = response.headers.get('location');
      const next = location ? publicSiteUrl(new URL(location, url).href) : null;
      if (!next || next.pathname !== path) throw new Error('Unexpected public site redirect');
      url = next;
      continue;
    }
    if (path !== '/' && [404, 410].includes(response.status)) {
      await response.body?.cancel();
      return { status: response.status, headers: response.headers, text: '' };
    }
    if (!response.ok || !response.body) throw new Error('Public site response unavailable');
    const body = response.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    let length = 0;
    try {
      for (;;) {
        const part = await body.read();
        if (part.done) return { status: response.status, headers: response.headers, text: text + decoder.decode() };
        length += part.value.length;
        if (length > contentLimit) throw new Error('Public site response exceeded its limit');
        text += decoder.decode(part.value, { stream: true });
      }
    } finally {
      await body.cancel();
    }
  }
  throw new Error('Public site redirected too many times');
}

export async function collectOwnSiteFindings() {
  const [home, robots, sitemap] = await Promise.all([
    publicPage('/', 2 * 1024 * 1024), publicPage('/robots.txt', 64 * 1024), publicPage('/sitemap.xml', 512 * 1024)
  ]);
  if (!home.headers.get('content-type')?.includes('text/html')) throw new Error('Homepage did not return HTML');
  const findings: Partial<Record<SiteCheck, string>> = {
    ...inspectHomepage(home.text, home.headers),
    ...inspectRobots(robots.text),
    ...inspectSitemap(sitemap.text)
  };
  const servicePath = servicePagePath(home.text);
  if (!servicePath) {
    findings.seo_service_crawl = 'The homepage has no link to a public service page.';
  } else {
    try {
      const page = await publicPage(servicePath, 2 * 1024 * 1024);
      Object.assign(findings, inspectServicePage({ status: page.status, html: page.text || null, headers: page.headers }));
    } catch {
      findings.seo_service_crawl = 'A public service page linked from the homepage could not be checked.';
    }
  }
  return findings;
}
