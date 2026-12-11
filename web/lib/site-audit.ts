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
  return findings;
}

async function publicPage(path: '/' | '/robots.txt' | '/sitemap.xml', contentLimit: number) {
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
      return { headers: response.headers, text: '' };
    }
    if (!response.ok || !response.body) throw new Error('Public site response unavailable');
    const body = response.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    let length = 0;
    try {
      for (;;) {
        const part = await body.read();
        if (part.done) return { headers: response.headers, text: text + decoder.decode() };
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
  const findings = inspectHomepage(home.text, home.headers);
  if (!/^user-agent\s*:/im.test(robots.text)) findings.seo_robots = 'The public robots.txt response had no User-agent rule.';
  if (!/<(?:urlset|sitemapindex)\b/i.test(sitemap.text)) findings.seo_sitemap = 'The public sitemap.xml response did not contain a sitemap or sitemap index.';
  return findings;
}
