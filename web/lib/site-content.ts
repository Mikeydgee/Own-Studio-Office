import { DomUtils, parseDocument } from 'htmlparser2';
import { publicSiteUrl } from './site-audit.ts';
import { siteOrigin } from './site-suggestions.ts';

/**
 * A read-only picture of the public studio website. The social studio uses it
 * to keep campaign copy in step with the pages the studio already publishes.
 */
export interface SitePage {
  path: string;
  title: string;
  description: string;
  headings: string[];
  text: string;
}

export interface SiteSnapshot {
  origin: string;
  fetchedAt: string;
  pages: SitePage[];
  missing: string[];
}

/** The pages worth reading first. Anything else waits until one is missing. */
export const sitePageOrder = [
  '/', '/residential', '/commercial', '/edesign', '/work', '/about', '/suitability'
] as const;

const limitBytes = 700 * 1024;
const clean = (value: string) => value.replace(/\s+/g, ' ').trim();
const normalPath = (pathname: string) => pathname === '/' ? '/' : pathname.replace(/\/+$/, '') || '/';

/** Public page paths from a sitemap. Other hosts and files are ignored. */
export function parseSitemap(xml: string, limit = 12): string[] {
  const found: string[] = [];
  for (const match of xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)) {
    const url = publicSiteUrl(match[1]!.replaceAll('&amp;', '&').replaceAll('&quot;', '"'));
    if (!url) continue;
    const path = normalPath(url.pathname);
    if (path === '/robots.txt' || path === '/sitemap.xml') continue;
    if (!found.includes(path)) found.push(path);
    if (found.length >= limit) break;
  }
  return found;
}

/** Title, description, headings and the first readable text of one page. */
export function readSitePage(html: string, path: string): SitePage | null {
  const source = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, ' ');
  const nodes = parseDocument(source).children;
  const first = (name: string) => DomUtils.getElementsByTagName(name, nodes)[0];
  const textOf = (node: Parameters<typeof DomUtils.textContent>[0] | undefined) =>
    node ? clean(DomUtils.textContent(node)) : '';
  const title = textOf(first('title')).slice(0, 200);
  const description = clean(
    DomUtils.getElementsByTagName('meta', nodes)
      .find(({ attribs }) => attribs.name?.toLowerCase() === 'description')?.attribs.content ?? ''
  ).slice(0, 400);
  const headings = ['h1', 'h2'].flatMap((name) =>
    DomUtils.getElementsByTagName(name, nodes).map((node) => textOf(node).slice(0, 140))
  ).filter(Boolean);
  const text = textOf(first('main') ?? first('body')).slice(0, 700);
  if (!title && !text) return null;
  return {
    path: normalPath(path),
    title,
    description,
    headings: [...new Set(headings)].slice(0, 12),
    text
  };
}

async function fetchText(path: string): Promise<string> {
  const start = publicSiteUrl(new URL(path, siteOrigin).href);
  if (!start) throw new Error('Not a studio website address');
  let url: URL = start;
  const signal = AbortSignal.timeout(7000);
  for (let hop = 0; hop < 3; hop += 1) {
    const response: Response = await fetch(url, {
      cache: 'no-store', redirect: 'manual', signal,
      headers: { 'User-Agent': 'OwnStudioDesk/1.0 social studio' }
    });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      const location = response.headers.get('location');
      const next: URL | null = location ? publicSiteUrl(new URL(location, url).href) : null;
      if (!next || normalPath(next.pathname) !== normalPath(new URL(path, siteOrigin).pathname)) {
        throw new Error('Unexpected public site redirect');
      }
      url = next;
      continue;
    }
    if (!response.ok || !response.body) throw new Error('Public site page unavailable');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    let length = 0;
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) return text + decoder.decode();
        length += part.value.length;
        if (length > limitBytes) throw new Error('Public site page is too large');
        text += decoder.decode(part.value, { stream: true });
      }
    } finally {
      await reader.cancel();
    }
  }
  throw new Error('Public site page redirected too many times');
}

/** Read the studio's own public pages. A failed page is reported, not guessed. */
export async function collectSiteSnapshot(): Promise<SiteSnapshot> {
  const sitemap = await fetchText('/sitemap.xml').catch(() => '');
  const listed = sitemap ? parseSitemap(sitemap) : [];
  const available = [...new Set([...listed, '/'])];
  const ordered = [
    ...sitePageOrder.filter((path) => available.includes(path)),
    ...available.filter((path) => !(sitePageOrder as readonly string[]).includes(path))
  ].slice(0, 7);

  const results = await Promise.allSettled(ordered.map(async (path) => ({
    path, html: await fetchText(path)
  })));
  const pages: SitePage[] = [];
  const missing: string[] = [];
  results.forEach((result, index) => {
    const path = ordered[index]!;
    if (result.status === 'rejected') {
      missing.push(path);
      return;
    }
    const page = readSitePage(result.value.html, path);
    if (page) pages.push(page);
    else missing.push(path);
  });
  return { origin: siteOrigin, fetchedAt: new Date().toISOString(), pages, missing };
}

/** The public project names shown on the website, without navigation headings. */
export function siteProjectNames(snapshot: SiteSnapshot | null): string[] {
  const work = snapshot?.pages.find((page) => page.path === '/work');
  if (!work) return [];
  const skip = /^(projects?|selected work|commercial|home|studio|journal|contact|make it your own\.?|showing all.*|all \d+.*|\d+ projects?)$/i;
  return work.headings
    .filter((heading) => heading.length >= 3 && heading.length <= 60 && !skip.test(heading))
    .slice(0, 4);
}

/** A price the website publishes, in whole pounds, when it states one. */
export function sitePrice(snapshot: SiteSnapshot | null): { label: string; pounds: number } | null {
  const page = snapshot?.pages.find((item) => item.path === '/edesign');
  const text = `${page?.description ?? ''} ${page?.text ?? ''}`;
  const match = text.match(/from\s*£\s?(\d{2,6})(?:\s*per\s*room)?/i);
  if (!match) return null;
  const pounds = Number(match[1]);
  return Number.isSafeInteger(pounds) ? { label: `from £${pounds.toLocaleString('en-GB')} per room`, pounds } : null;
}

/** True when the website describes a service page for this path. */
export const siteHasPage = (snapshot: SiteSnapshot | null, path: string) =>
  Boolean(snapshot?.pages.some((page) => page.path === path));

/** The studio base named on the website, when it names one. */
export function siteLocation(snapshot: SiteSnapshot | null): string | null {
  const text = snapshot?.pages.map((page) => `${page.title} ${page.description}`).join(' ') ?? '';
  return /\bNottingham\b/i.test(text) ? 'Nottingham' : null;
}
