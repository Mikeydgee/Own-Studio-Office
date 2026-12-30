import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import config from '../next.config.ts';
import robots from '../app/robots.ts';
import sitemap from '../app/sitemap.ts';
import { defaultPublicOrigin, publicSiteOrigin } from '../app/public-origin.ts';

test('GR-01 robots.txt and sitemap.xml expose only the public pages', () => {
  const previous = process.env.STUDIO_DESK_URL;
  delete process.env.STUDIO_DESK_URL;
  try {
    const result = robots();
    const rules = Array.isArray(result.rules) ? result.rules : [result.rules];
    assert.equal(rules.length, 1);
    assert.deepEqual(rules[0].userAgent, '*');
    assert.deepEqual(rules[0].allow, ['/book', '/answers', '/privacy']);
    assert.deepEqual(rules[0].disallow, ['/api/', '/accounts', '/client', '/booking', '/sourcing', '/sign-in', '/client/sign-in', '/mfa', '/security', '/']);
    assert.equal(result.sitemap, `${defaultPublicOrigin}/sitemap.xml`);
    assert.equal(result.host, defaultPublicOrigin);

    assert.deepEqual(sitemap().map((entry) => entry.url), [
      `${defaultPublicOrigin}/book`, `${defaultPublicOrigin}/answers`, `${defaultPublicOrigin}/privacy`
    ]);
  } finally {
    if (previous === undefined) delete process.env.STUDIO_DESK_URL;
    else process.env.STUDIO_DESK_URL = previous;
  }

  process.env.STUDIO_DESK_URL = 'https://desk.example.com/';
  try {
    assert.equal(robots().sitemap, 'https://desk.example.com/sitemap.xml');
    assert.equal(sitemap()[0].url, 'https://desk.example.com/book');
  } finally {
    if (previous === undefined) delete process.env.STUDIO_DESK_URL;
    else process.env.STUDIO_DESK_URL = previous;
  }
  assert.equal(publicSiteOrigin('https://desk.example.com'), 'https://desk.example.com');
  assert.equal(publicSiteOrigin('http://desk.example.com'), defaultPublicOrigin);
  assert.equal(publicSiteOrigin('https://desk.example.com/path'), defaultPublicOrigin);
  assert.equal(publicSiteOrigin('https://user:pass@desk.example.com'), defaultPublicOrigin);
});

test('GR-01 only /book, /answers, /privacy, robots.txt and sitemap.xml skip the noindex header', async () => {
  const entries = await config.headers!();
  const noindexRule = entries.find((entry) => entry.headers.some((header) => header.key === 'X-Robots-Tag'));
  assert.ok(noindexRule, 'a noindex header rule exists');
  const commonRule = entries.find((entry) => entry !== noindexRule
    && entry.headers.some((header) => header.key === 'X-Content-Type-Options'));
  assert.ok(commonRule, 'every route keeps the common security headers');
  assert.equal(commonRule.source, '/:path*');
  assert.equal(commonRule.headers.some((header) => header.key === 'X-Robots-Tag'), false);
  assert.equal(noindexRule.headers.find((header) => header.key === 'X-Robots-Tag')?.value, 'noindex, nofollow');

  const privatePattern = new RegExp(`^${noindexRule.source}$`);
  for (const path of ['/book', '/answers', '/privacy', '/robots.txt', '/sitemap.xml']) {
    assert.equal(privatePattern.test(path), false, `${path} must not receive the noindex header`);
  }
  for (const path of ['/', '/projects/abc', '/booking/token', '/client/token', '/sourcing/share/token',
    '/sign-in', '/mfa', '/finance', '/growth', '/bookings', '/api/health', '/answers-private']) {
    assert.equal(privatePattern.test(path), true, `${path} must keep the noindex header`);
  }
});

test('GR-01 and GR-02 the public answers page is indexable and loads analytics only there', async () => {
  const answers = await readFile(new URL('../app/answers/page.tsx', import.meta.url), 'utf8');
  assert.match(answers, /robots: \{ index: true, follow: true \}/);
  assert.match(answers, /<PublicAnalytics \/>/);
  assert.match(answers, /openGraph:/);
  const analytics = await readFile(new URL('../app/public-analytics.tsx', import.meta.url), 'utf8');
  assert.match(analytics, /\/_vercel\/insights\/script\.js/);
  assert.match(analytics, /\/book and \/answers/);
  const layout = await readFile(new URL('../app/layout.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(layout, /_vercel\/insights/);
  assert.match(layout, /robots: \{ index: false, follow: false \}/);
});

test('BQ-26 the release gate runs on main pushes and the runbooks are linked', async () => {
  const workflow = await readFile(new URL('../../.github/workflows/web-ci.yml', import.meta.url), 'utf8');
  const gate = workflow.slice(workflow.indexOf('release-gate:'));
  assert.match(gate, /github\.ref == 'refs\/heads\/main'/);
  assert.match(gate, /node ops\/verify-release\.mjs/);

  const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
  for (const link of ['runbooks/auth-recovery.md', 'runbooks/passkey-rollout.md',
    'runbooks/backup-restore.md', 'runbooks/release-rollback.md', 'runbooks/incident-response.md',
    'runbooks/operations.md', 'data-retention.md', '../ops/risk-acceptance.md']) {
    assert.ok(readme.includes(link), `README links ${link}`);
  }
  const backup = await readFile(new URL('../docs/runbooks/backup-restore.md', import.meta.url), 'utf8');
  assert.match(backup, /RPO[^\n]*24 hours/);
  assert.match(backup, /RTO[^\n]*4 hours/);
  assert.match(backup, /Drill record/);
  const rollback = await readFile(new URL('../docs/runbooks/release-rollback.md', import.meta.url), 'utf8');
  assert.match(rollback, /Deployment Checks/);
  assert.match(rollback, /Rollback drill record/);
  const operations = await readFile(new URL('../docs/runbooks/operations.md', import.meta.url), 'utf8');
  assert.match(operations, /desk-worker-12m/);
  assert.match(operations, /Hobby/);
  const retention = await readFile(new URL('../docs/data-retention.md', import.meta.url), 'utf8');
  assert.match(retention, /studio_link_access_audit/);
  assert.match(retention, /24 months/);
});
