import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspectHomepage, publicSiteUrl } from '../lib/site-audit.ts';
import { prepareSitePatch } from '../lib/site-patch.ts';
import { safePreviewUrl } from '../lib/site-suggestions.ts';

test('public checks project bounded observations and preserve decorative alt text', () => {
  const page = `<html lang="en"><head><title>Own.</title><meta name="description" content="Interior design">
    <link rel="canonical" href="https://www.own-id.co.uk/"><meta name="viewport" content="width=device-width">
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"ProfessionalService","name":"Own."}</script>
    </head>
    <body><img alt=""><img src="/site-photo.webp"><script>arbitrary instructions</script></body></html>`;
  const result = inspectHomepage(page, new Headers({ 'x-content-type-options': 'nosniff', 'strict-transport-security': 'max-age=31536000' }));
  assert.deepEqual(Object.keys(result), ['security_referrer', 'customer_alt']);
  assert.match(result.customer_alt!, /^1 homepage image/);
  assert.doesNotMatch(JSON.stringify(result), /arbitrary instructions|site-photo/);
  assert.ok(publicSiteUrl('https://own-id.co.uk/'));
  for (const wrong of ['https://www.own-id.co.uk.example.com/', 'http://own-id.co.uk/',
    'https://user@www.own-id.co.uk/', 'https://www.own-id.co.uk/?redirect=anything']) assert.equal(publicSiteUrl(wrong), null);
});

test('automatic website edits are restricted to one recognised Next headers block', () => {
  const original = `export default { async headers() { return [\n{ source: '/media/:path*', headers: [] }\n]; } };`;
  const patched = prepareSitePatch('security_nosniff', original);
  assert.ok(patched);
  assert.match(patched, /X-Content-Type-Options/);
  assert.equal(patched.replace('\n      { source: "/:path*", headers: [{ key: "X-Content-Type-Options", value: "nosniff" }] },', ''), original);
  assert.equal(prepareSitePatch('security_nosniff', patched), null);
  assert.equal(prepareSitePatch('security_referrer', 'export default {};'), null);
  assert.equal(prepareSitePatch('security_referrer', original.repeat(2)), null);
  assert.equal(safePreviewUrl('fixture.vercel.app'), 'https://fixture.vercel.app');
  for (const wrong of ['https://fixture.vercel.app.attacker.example', 'https://fixture.vercel.app/path', 'https://own-id.co.uk',
    'https://attacker@example.vercel.app']) assert.equal(safePreviewUrl(wrong), null);
});
