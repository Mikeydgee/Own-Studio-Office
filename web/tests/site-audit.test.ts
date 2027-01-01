import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspectHomepage, publicSiteUrl } from '../lib/site-audit.ts';
import { prepareSitePatch, sitePatchFromSource, sitePatchPlan, sitePatchPreviewText } from '../lib/site-patch.ts';
import {
  connectionFieldLabels, connectionFieldState, filterSuggestions, parseSiteFilter, parseSitePanel, parseSuggestionCode,
  releaseSteps, safePreviewUrl, safePullUrl, scanHealth, siteConnectionState, sitePageHref, siteReturnHref, siteSummary,
  sortSuggestions, suggestionGroup, suggestionNextStep, suggestionStatusLabel, suggestionSupport, suggestionTone, SITE_SCAN_STALE_HOURS,
  type SiteConnectionField, type SiteConnectionState, type SiteSuggestion
} from '../lib/site-suggestions.ts';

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

const base: SiteSuggestion = {
  code: 'security_nosniff', evidence: 'The public homepage response does not set X-Content-Type-Options to nosniff.',
  present: true, state: 'new', requested_by: null, work_id: null, task_id: null, pull_number: null,
  preview_repo: null, preview_base: null, preview_project: null, preview_branch: null, preview_sha: null, preview_url: null
};

const verified: Pick<SiteConnectionState, 'ready' | 'github'> = { ready: true, github: 'verified' };

function variant(overrides: Partial<SiteSuggestion>): SiteSuggestion {
  return { ...base, ...overrides };
}

test('suggestion status uses plain words, keeps held separate and treats cleared checks as passed', () => {
  assert.equal(suggestionTone(variant({})), 'needs-work');
  assert.equal(suggestionStatusLabel(variant({})), 'Needs work');
  assert.equal(suggestionTone(variant({ state: 'held' })), 'held');
  assert.equal(suggestionGroup(variant({ state: 'held' })), 'held');
  assert.equal(suggestionGroup(variant({ state: 'requested' })), 'in-progress');
  assert.equal(suggestionGroup(variant({ state: 'previewing' })), 'in-progress');
  assert.equal(suggestionGroup(variant({ state: 'ready' })), 'in-progress');
  assert.equal(suggestionGroup(variant({ state: 'approved' })), 'in-progress');
  assert.equal(suggestionStatusLabel(variant({ state: 'ready' })), 'Preview ready to test');
  assert.equal(suggestionStatusLabel(variant({ state: 'approved' })), 'Approved for release');
  assert.equal(suggestionTone(variant({ present: false })), 'passed');
  assert.equal(suggestionGroup(variant({ present: false, state: 'new' })), 'passed');
  assert.match(suggestionStatusLabel(variant({ present: false })), /^Passed since last check/);
  assert.equal(suggestionTone(variant({ present: false, state: 'held' })), 'passed');
  assert.match(suggestionStatusLabel(variant({ present: false, state: 'held' })), /was held/);
});

test('filters, sorting and summary agree with the plain status groups', () => {
  const rows = [
    variant({ present: false }),
    variant({ code: 'seo_title', state: 'requested' }),
    variant({ code: 'seo_description', state: 'held' }),
    variant({ code: 'customer_alt' })
  ];
  const summary = siteSummary(rows);
  assert.deepEqual(summary, { needsWork: 1, inProgress: 1, held: 1, passed: 1, total: 4 });
  assert.deepEqual(filterSuggestions(rows, 'held').map((row) => row.code), ['seo_description']);
  assert.deepEqual(filterSuggestions(rows, 'in-progress').map((row) => row.code), ['seo_title']);
  assert.deepEqual(filterSuggestions(rows, 'passed').map((row) => row.code), ['security_nosniff']);
  assert.equal(filterSuggestions(rows, 'all').length, 4);
  assert.deepEqual(sortSuggestions(rows).map((row) => suggestionGroup(row)), ['needs-work', 'in-progress', 'held', 'passed']);
  assert.equal(parseSiteFilter('held'), 'held');
  assert.equal(parseSiteFilter('unknown'), 'all');
  assert.equal(parseSiteFilter(null), 'all');
});

function field(overrides: Partial<SiteConnectionField>): SiteConnectionField {
  return { key: 'STUDIO_SITE_REPO', label: 'Website GitHub repository (owner/name)', configured: false, saved: false, ...overrides };
}

test('connection state names the missing setting, waiting deploy and GitHub sign-in state', () => {
  assert.equal(connectionFieldState(field({ configured: true })), 'ready');
  assert.equal(connectionFieldState(field({ saved: true })), 'waiting-for-deploy');
  assert.equal(connectionFieldState(field({ blocked: true })), 'managed-elsewhere');
  assert.equal(connectionFieldState(field({})), 'missing');
  assert.equal(connectionFieldLabels['waiting-for-deploy'], 'Saved in Vercel · deploy the Desk to use it');

  const missing = siteConnectionState({
    deskOrigin: true,
    fields: [
      field({ key: 'STUDIO_SITE_REPO', label: 'Website GitHub repository', configured: true }),
      field({ key: 'STUDIO_SITE_VERCEL_TOKEN', label: 'Website deployment status token' })
    ]
  });
  assert.equal(missing.ready, false);
  assert.equal(missing.github, 'unverified');
  assert.match(missing.headline, /1 connection setting needs attention/);
  assert.match(missing.detail, /Website deployment status token/);

  const waiting = siteConnectionState({
    deskOrigin: true,
    fields: [field({ configured: true, saved: true, label: 'Repository' }), field({ label: 'Token', saved: true })]
  });
  assert.equal(waiting.ready, false);
  assert.match(waiting.detail, /Saved in Vercel but not live yet: Token\. Deploy the Desk/);

  const unverified = siteConnectionState({ deskOrigin: true, fields: [field({ configured: true })] });
  assert.equal(unverified.ready, true);
  assert.equal(unverified.github, 'unverified');
  assert.match(unverified.headline, /confirm the GitHub sign-in/);

  const verifiedNow = siteConnectionState({
    deskOrigin: true, fields: [field({ configured: true })],
    lastCheck: { ok: true, at: '2026-12-30T10:00:00.000Z', note: null }
  });
  assert.equal(verifiedNow.github, 'verified');
  assert.match(verifiedNow.headline, /Website connection verified/);
  assert.match(verifiedNow.detail, /verified on/);

  const failed = siteConnectionState({
    deskOrigin: true, fields: [field({ configured: true })],
    lastCheck: { ok: false, at: '2026-12-30T10:00:00.000Z', note: 'GitHub access or the matching Vercel project and domain could not be verified.' }
  });
  assert.equal(failed.github, 'failed');
  assert.match(failed.headline, /could not be verified/);
  assert.match(failed.detail, /GitHub access/);

  const noOrigin = siteConnectionState({ deskOrigin: false, fields: [field({ configured: true })] });
  assert.equal(noOrigin.ready, false);
  assert.match(noOrigin.headline, /public address is needed first/);
});

test('scan state never hides a failed read or a stale or failed check', () => {
  const now = new Date('2026-12-30T12:00:00.000Z');
  assert.equal(scanHealth(null, now).tone, 'unavailable');
  assert.doesNotMatch(scanHealth(null, now).detail, /awaiting|no completed/i);
  assert.equal(scanHealth({ last_attempt_at: null, last_success_at: null, outcome: null }, now).tone, 'never');
  assert.equal(scanHealth({ last_attempt_at: '2026-12-30T11:59:00.000Z', last_success_at: null, outcome: 'running' }, now).tone, 'running');
  assert.equal(scanHealth({ last_attempt_at: '2026-12-30T11:00:00.000Z', last_success_at: null, outcome: 'unavailable' }, now).tone, 'failed');
  const recent = scanHealth({ last_attempt_at: '2026-12-30T08:00:00.000Z', last_success_at: '2026-12-30T08:00:00.000Z', outcome: 'complete' }, now);
  assert.equal(recent.tone, 'ok');
  assert.match(recent.detail, /Last successful check/);
  const stale = scanHealth({ last_attempt_at: '2026-12-28T08:00:00.000Z', last_success_at: '2026-12-28T08:00:00.000Z', outcome: 'complete' }, now);
  assert.equal(stale.tone, 'stale');
  assert.match(stale.detail, /days ago/);
  assert.ok((now.getTime() - Date.parse('2026-12-28T08:00:00.000Z')) / 3_600_000 > SITE_SCAN_STALE_HOURS);
  const latestFailed = scanHealth({ last_attempt_at: '2026-12-30T11:00:00.000Z', last_success_at: '2026-12-30T08:00:00.000Z', outcome: 'unavailable' }, now);
  assert.equal(latestFailed.tone, 'failed');
  assert.match(latestFailed.detail, /previous results are still shown/);
});

test('each suggestion state has one plain next step and the right blocker', () => {
  const auto = true;
  const off: Pick<SiteConnectionState, 'ready' | 'github'> = { ready: false, github: 'unverified' };
  const ctx = (connection: Pick<SiteConnectionState, 'ready' | 'github'>, selfImplement = auto, previewMatches = true) => ({ connection, selfImplement, previewMatches });

  const needsWork = suggestionNextStep(variant({}), ctx(off));
  assert.equal(needsWork.key, 'implement');
  assert.equal(needsWork.panel, 'implement');
  assert.match(needsWork.blocker ?? '', /website connection is not configured/);
  assert.equal(suggestionNextStep(variant({}), ctx(verified)).blocker, undefined);

  assert.equal(suggestionNextStep(variant({ state: 'held' }), ctx(verified)).key, 'restore');
  assert.equal(suggestionNextStep(variant({ state: 'requested' }), ctx(verified)).key, 'prepare');
  assert.equal(suggestionNextStep(variant({ state: 'requested' }), ctx({ ready: true, github: 'unverified' })).key, 'link-pull');
  assert.match(suggestionNextStep(variant({ state: 'requested' }), ctx({ ready: true, github: 'unverified' })).blocker ?? '', /Confirm the GitHub connection/);
  assert.equal(suggestionNextStep(variant({ state: 'requested', code: 'seo_title' }), ctx(off, false)).key, 'link-pull');
  assert.equal(suggestionNextStep(variant({ state: 'requested', code: 'seo_title' }), ctx(off, false)).blocker, undefined);

  const previewing = variant({ state: 'previewing', pull_number: 4, preview_branch: 'own-site/security-nosniff-1' });
  assert.equal(suggestionNextStep(previewing, ctx(verified)).key, 'check-preview');
  assert.equal(suggestionNextStep({ ...previewing, pull_number: null }, ctx(verified)).key, 'link-pull');

  const ready = variant({ state: 'ready', pull_number: 4, preview_sha: 'a'.repeat(40), preview_url: 'https://fixture.vercel.app' });
  assert.equal(suggestionNextStep(ready, ctx(verified)).key, 'review-preview');
  assert.equal(suggestionNextStep(ready, ctx(verified)).panel, 'approve');
  assert.match(suggestionNextStep(ready, ctx(verified, true, false)).blocker ?? '', /does not match/);

  assert.equal(suggestionNextStep(variant({ state: 'approved', pull_number: 4, preview_sha: 'a'.repeat(40) }), ctx(verified)).key, 'open-pull');
  assert.equal(suggestionNextStep(variant({ present: false, state: 'new' }), ctx(verified)).key, 'none');
  assert.match(suggestionSupport(true), /header edit itself/);
  assert.match(suggestionSupport(false), /linked here by hand/);
});

test('release path shows implement, preview, approve, merge and live deploy in order', () => {
  const ctx = { connection: verified, selfImplement: true, previewMatches: true };
  const fresh = releaseSteps(variant({}), ctx);
  assert.deepEqual(fresh.map((step) => step.key), ['implement', 'preview', 'approve', 'merge', 'live']);
  assert.deepEqual(fresh.map((step) => step.state), ['current', 'todo', 'todo', 'todo', 'todo']);

  const ready = variant({ state: 'ready', pull_number: 4, preview_branch: 'own-site/security-nosniff-1', preview_sha: 'a'.repeat(40), preview_url: 'https://fixture.vercel.app' });
  assert.deepEqual(releaseSteps(ready, ctx).map((step) => step.state), ['done', 'done', 'current', 'todo', 'todo']);
  assert.equal(releaseSteps(ready, { ...ctx, previewMatches: false })[1].state, 'current');

  const approved = variant({ ...ready, state: 'approved' });
  assert.deepEqual(releaseSteps(approved, ctx).map((step) => step.state), ['done', 'done', 'done', 'current', 'todo']);
  const passed = variant({ ...approved, present: false });
  assert.deepEqual(releaseSteps(passed, ctx).map((step) => step.state), ['done', 'done', 'done', 'done', 'done']);
  const manual = variant({ code: 'seo_title' });
  assert.match(releaseSteps(manual, { ...ctx, selfImplement: false })[0].detail, /link an own-site\/ pull request/);
});

test('website change preview shows the exact supported line and refuses unsafe edits', () => {
  const source = `export default {\n  async headers() {\n    return [\n      { source: '/media/:path*', headers: [] }\n    ];\n  }\n};`;
  const plan = sitePatchPlan('security_referrer');
  assert.equal(plan?.key, 'Referrer-Policy');
  assert.equal(plan?.value, 'strict-origin-when-cross-origin');
  assert.equal(plan?.scope, '/:path*');
  assert.equal(sitePatchPlan('seo_title'), null);
  assert.match(sitePatchPreviewText('security_referrer') ?? '', /\+\s+\{ source: "\/:path\*"/);

  const ok = sitePatchFromSource('security_referrer', source);
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.match(ok.diff, /\n\+\s+\{ source: "\/:path\*", headers: \[\{ key: "Referrer-Policy", value: "strict-origin-when-cross-origin" \}\] \},/);
    assert.match(ok.diff, /\n +\{ source: '\/media/);
    assert.equal((ok.after.match(/Referrer-Policy/g) ?? []).length, 1);
  }
  const already = sitePatchFromSource('security_referrer', `${source.slice(0, 12)} // Referrer-Policy\n${source.slice(12)}`);
  assert.equal(already.ok, false);
  if (!already.ok) assert.match(already.reason, /already mentions Referrer-Policy/);
  const unsupported = sitePatchFromSource('seo_title', source);
  assert.equal(unsupported.ok, false);
  if (!unsupported.ok) assert.match(unsupported.reason, /does not make this edit automatically/);
  const wrongShape = sitePatchFromSource('security_nosniff', 'export default {};');
  assert.equal(wrongShape.ok, false);
  if (!wrongShape.ok) assert.match(wrongShape.reason, /does not match the supported headers\(\) structure/);
});

test('own.site URLs keep the filter and suggestion, and return links reject other pages', () => {
  assert.equal(sitePageHref({}), '/own.site');
  assert.equal(sitePageHref({ filter: 'all' }), '/own.site');
  assert.equal(sitePageHref({ filter: 'held' }), '/own.site?filter=held');
  assert.equal(sitePageHref({ filter: 'held', suggestion: 'security_nosniff', panel: 'implement', notice: 'linked' }),
    '/own.site?filter=held&suggestion=security_nosniff&panel=implement&notice=linked');
  assert.equal(sitePageHref({ suggestion: 'security_nosniff', panel: 'details' }), '/own.site?suggestion=security_nosniff');
  assert.equal(sitePageHref({ suggestion: 'not_a_check', panel: 'implement' }), '/own.site');
  assert.equal(sitePageHref({ panel: 'connections' }), '/own.site?panel=connections');
  assert.equal(parseSitePanel('approve'), 'approve');
  assert.equal(parseSitePanel('nonsense'), null);
  assert.equal(parseSuggestionCode('security_nosniff'), 'security_nosniff');
  assert.equal(parseSuggestionCode('__proto__'), null);

  assert.equal(siteReturnHref('/own.site?filter=held&suggestion=security_nosniff&panel=implement', 'linked'),
    '/own.site?filter=held&suggestion=security_nosniff&panel=implement&notice=linked');
  assert.equal(siteReturnHref('https://evil.example/own.site?notice=x', 'held'), '/own.site?notice=held');
  assert.equal(siteReturnHref('//evil.example/own.site', 'held'), '/own.site?notice=held');
  assert.equal(siteReturnHref('/integrations?notice=held', 'held'), '/own.site?notice=held');
  assert.equal(siteReturnHref(undefined, 'held'), '/own.site?notice=held');
  assert.equal(siteReturnHref('/own.site?notice=<script>', 'held'), '/own.site?notice=held');

  assert.equal(safePullUrl('Mikeydgee/Own-Studio-Office', 12), 'https://github.com/Mikeydgee/Own-Studio-Office/pull/12');
  for (const wrong of [['owner/repo/extra', 1], ['owner/repo', 0], ['owner/repo', -1], ['owner repo', 1], [null, 1]] as const) {
    assert.equal(safePullUrl(wrong[0], wrong[1]), null);
  }
});
