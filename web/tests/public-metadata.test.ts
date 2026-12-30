import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  PRIVATE_ROBOTS_PATHS, PUBLIC_BASE_FALLBACK, PUBLIC_PAGES, isIndexablePublicPath,
  publicBaseUrl, publicPageMetadata, robotsPolicy, sitemapEntries
} from '../lib/public-metadata.ts';
import nextConfig from '../next.config.ts';

const base = new URL('https://desk.example/');

test('public base URL requires https without credentials and otherwise uses the documented fallback', () => {
  assert.equal(publicBaseUrl('https://desk.example/some/path?x=1').toString(), 'https://desk.example/');
  assert.equal(publicBaseUrl('').toString(), PUBLIC_BASE_FALLBACK + '/');
  assert.equal(publicBaseUrl(undefined).toString(), `${PUBLIC_BASE_FALLBACK}/`);
  assert.equal(publicBaseUrl('http://desk.example').toString(), `${PUBLIC_BASE_FALLBACK}/`);
  assert.equal(publicBaseUrl('https://user:pass@desk.example').toString(), `${PUBLIC_BASE_FALLBACK}/`);
  assert.equal(publicBaseUrl('not a url').toString(), `${PUBLIC_BASE_FALLBACK}/`);
});

test('public pages get indexable metadata with canonical and social cards', () => {
  for (const page of ['book', 'answers', 'privacy'] as const) {
    const entry = PUBLIC_PAGES[page];
    const meta = publicPageMetadata(page, base);
    assert.equal(meta.robots && typeof meta.robots === 'object' ? meta.robots.index : null, true);
    assert.equal(meta.robots && typeof meta.robots === 'object' ? meta.robots.follow : null, true);
    assert.equal(meta.title, entry.title);
    assert.equal(meta.description, entry.description);
    assert.equal(meta.alternates?.canonical, `https://desk.example${entry.path}`);
    const og = meta.openGraph as { url?: string; title?: string; siteName?: string; locale?: string };
    assert.equal(og.url, `https://desk.example${entry.path}`);
    assert.equal(og.title, entry.title);
    assert.equal(og.siteName, 'Own. Interior Design');
    assert.equal(og.locale, 'en_GB');
    const twitter = meta.twitter as { card?: string; title?: string };
    assert.equal(twitter.card, 'summary');
    assert.equal(twitter.title, entry.title);
    assert.equal((meta.metadataBase as URL | undefined)?.origin, 'https://desk.example');
  }
  assert.match(PUBLIC_PAGES.book.title, /Book a visit/);
  assert.match(PUBLIC_PAGES.book.description, /Nottingham/);
  assert.equal(isIndexablePublicPath('/book'), true);
  assert.equal(isIndexablePublicPath('/answers?category=fees'), true);
  assert.equal(isIndexablePublicPath('/privacy'), true);
  for (const privatePath of ['/', '/accounts', '/client/abc', '/client/projects/1', '/booking/token',
    '/sourcing/share/token', '/sign-in', '/client/sign-in', '/mfa', '/security', '/book/extra', '/financial']) {
    assert.equal(isIndexablePublicPath(privatePath), false, privatePath);
  }
});

test('robots.txt allows only the public pages and disallows private and token routes', () => {
  const robots = robotsPolicy(base);
  const rules = Array.isArray(robots.rules) ? robots.rules[0] : robots.rules;
  assert.equal(rules.userAgent, '*');
  assert.deepEqual(rules.allow, ['/book', '/answers', '/privacy']);
  for (const path of ['/', '/api/', '/accounts', '/client', '/booking', '/sourcing', '/sign-in', '/client/sign-in', '/mfa', '/security']) {
    assert.ok((rules.disallow as string[]).includes(path), path);
  }
  assert.deepEqual([...PRIVATE_ROBOTS_PATHS].sort(), [...(rules.disallow as string[])].sort());
  assert.equal(robots.sitemap, 'https://desk.example/sitemap.xml');
  assert.equal(robots.host, 'https://desk.example');
});

test('sitemap lists exactly the three public pages and keeps private routes out', () => {
  const entries = sitemapEntries(base);
  assert.deepEqual(entries.map((entry) => entry.url), [
    'https://desk.example/book', 'https://desk.example/answers', 'https://desk.example/privacy'
  ]);
  for (const entry of entries) {
    assert.ok(!/accounts|client|booking\/|sourcing|sign-in|mfa|security/.test(entry.url!));
    assert.ok(entry.url!.startsWith('https://'));
  }
});

test('response headers keep noindex on private routes and exempt the public pages', async () => {
  assert.equal(typeof nextConfig.headers, 'function');
  const rules = await nextConfig.headers!();
  const all = rules.find((rule) => rule.source === '/:path*');
  assert.ok(all);
  assert.equal(all!.headers.some((header) => header.key.toLowerCase() === 'x-robots-tag'), false);
  for (const key of ['X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy', 'Strict-Transport-Security']) {
    assert.ok(all!.headers.some((header) => header.key === key), key);
  }
  const scoped = rules.find((rule) => rule.source.startsWith('/(?!') || rule.source.startsWith('/(('));
  assert.ok(scoped, 'scoped robots header rule exists');
  assert.deepEqual(scoped!.headers, [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }]);
  const matcher = new RegExp(`^${scoped!.source.replace(/\\\\/g, '\\')}$`);
  for (const privatePath of ['/', '/accounts', '/client/abc', '/booking/token', '/sourcing/share/token',
    '/sign-in', '/client/sign-in', '/mfa', '/security', '/api/health', '/bookings', '/answers-old', '/robots.txt.bak']) {
    assert.equal(matcher.test(privatePath), true, `noindex should match ${privatePath}`);
  }
  for (const publicPath of ['/book', '/answers', '/privacy', '/robots.txt', '/sitemap.xml']) {
    assert.equal(matcher.test(publicPath), false, `noindex must not match ${publicPath}`);
  }
});
