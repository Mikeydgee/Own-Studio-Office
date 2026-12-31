import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasLocalBusinessJsonLd, inspectHomepage, inspectRobots, inspectServicePage, inspectSitemap, servicePagePath } from '../lib/site-audit.ts';

const cleanHead = `<head><title>Own. Interior Design</title><meta name="description" content="Interior design in Nottingham">
  <link rel="canonical" href="https://www.own-id.co.uk/"><meta name="viewport" content="width=device-width">
  <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","name":"Own."},{"@type":"ProfessionalService","name":"Own. Interior Design"}]}</script>
  </head><body><img alt="Room"><a href="/residential">Residential</a></body>`;
const cleanHeaders = new Headers({
  'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin',
  'strict-transport-security': 'max-age=31536000'
});

test('GR-09 clean homepage, robots, sitemap and service page yield no findings', () => {
  const home = inspectHomepage(`<html lang="en">${cleanHead}</html>`, cleanHeaders);
  assert.deepEqual(home, {});
  assert.deepEqual(inspectRobots('User-Agent: *\nAllow: /\nSitemap: https://www.own-id.co.uk/sitemap.xml\n'), {});
  assert.deepEqual(inspectSitemap(`<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
    <url><loc>https://www.own-id.co.uk/</loc></url><url><loc>https://www.own-id.co.uk/residential</loc></url></urlset>`), {});
  assert.deepEqual(inspectServicePage({ status: 200, html: `<html><head><title>Residential</title></head><body>Work</body></html>`, headers: cleanHeaders }), {});
  assert.equal(servicePagePath(`<html>${cleanHead}</html>`), '/residential');
});

test('GR-09 noindex, root robots disallow, sitemap problems and a blocked service page yield findings', () => {
  const metaNoindex = inspectHomepage(`<html lang="en">${cleanHead.replace('</head>', '<meta name="robots" content="noindex, follow"></head>')}</html>`, cleanHeaders);
  assert.ok(metaNoindex.seo_noindex);
  assert.deepEqual(Object.keys(metaNoindex), ['seo_noindex'], 'a LocalBusiness JSON-LD page only reports noindex');
  const headerNoindex = inspectHomepage(`<html lang="en">${cleanHead}</html>`, new Headers({
    'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin',
    'strict-transport-security': 'max-age=31536000', 'x-robots-tag': 'noindex, nofollow'
  }));
  assert.ok(headerNoindex.seo_noindex);

  const blocked = inspectRobots('User-Agent: *\nDisallow: /\n');
  assert.ok(blocked.seo_robots_blocked);
  assert.ok(blocked.seo_robots_sitemap);

  const invalidSitemap = inspectSitemap('<urlset><url><loc>http://example.com/page</loc></url><url><loc>https://www.own-id.co.uk/?secret=1</loc></url></urlset>');
  assert.ok(invalidSitemap.seo_sitemap_urls);
  assert.ok(inspectSitemap('<html>not a sitemap</html>').seo_sitemap);

  assert.ok(inspectServicePage({ status: 404, html: null, headers: cleanHeaders }).seo_service_crawl);
  assert.ok(inspectServicePage({
    status: 200, html: '<html><head><title>Service</title></head></html>', headers: new Headers({ 'x-robots-tag': 'noindex' })
  }).seo_service_crawl);
  assert.equal(hasLocalBusinessJsonLd('<script type="application/ld+json">{"@type":"Organization"}</script>'), false);
  assert.equal(hasLocalBusinessJsonLd('<script type="application/ld+json">not json</script>'), false);
  assert.equal(hasLocalBusinessJsonLd('<script type="application/ld+json">{"@type":"LocalBusiness"}</script>'), true);
  const noStructure = inspectHomepage(`<html lang="en">${cleanHead.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, '')}</html>`, cleanHeaders);
  assert.ok(noStructure.seo_local_business);
});
