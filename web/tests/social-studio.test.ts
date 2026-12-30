import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildSocialPlan, campaignAngles, isCampaignAngle, isSocialStream, planDate,
  rankCampaignAngles, recommendChannels
} from '../lib/social-studio.ts';
import {
  parseSitemap, readSitePage, siteLocation, sitePrice, siteProjectNames, type SiteSnapshot
} from '../lib/site-content.ts';

const snapshot: SiteSnapshot = {
  origin: 'https://www.own-id.co.uk',
  fetchedAt: '2026-12-13T10:00:00.000Z',
  pages: [
    {
      path: '/', title: 'Interior Designer Nottingham | own. Interior Design',
      description: 'Own. is a Nottingham interior design studio creating homes and commercial spaces.',
      headings: [], text: ''
    },
    {
      path: '/edesign', title: 'Online Interior Design UK | Own. eDesign',
      description: 'Online interior design for one room, UK-wide. Fixed fees from £295 per room.',
      headings: [], text: ''
    },
    {
      path: '/work', title: 'Projects | own. Interior Design',
      description: 'Selected homes and brand environments.',
      headings: ['Projects', 'La Perla', 'The Well Apartments', 'Links of London', 'Make it your own.'],
      text: ''
    }
  ],
  missing: []
};

test('the sitemap reader accepts only public studio pages', () => {
  const xml = `<?xml version="1.0"?><urlset>
    <url><loc>https://www.own-id.co.uk/</loc></url>
    <url><loc>https://www.own-id.co.uk/residential</loc></url>
    <url><loc>https://www.own-id.co.uk/residential/</loc></url>
    <url><loc>https://example.com/work</loc></url>
    <url><loc>https://own-id.co.uk/work</loc></url>
    <url><loc>https://www.own-id.co.uk/robots.txt</loc></url>
  </urlset>`;
  assert.deepEqual(parseSitemap(xml), ['/', '/residential', '/work']);
  assert.deepEqual(parseSitemap(xml, 1), ['/']);
});

test('a public page gives its title, description, headings and readable text', () => {
  const page = readSitePage(`<html><head>
    <title>Residential Interior Design Nottingham | Own.</title>
    <meta name="description" content="A personal residential design service from our Nottingham studio.">
    </head><body><main><h1>Shaped around you.</h1><h2>Guiding Principles</h2>
    <p>Good design starts with listening.</p></main>
    <script>secretTracking()</script><style>.x{color:red}</style></body></html>`, '/residential');
  assert.ok(page);
  assert.equal(page.path, '/residential');
  assert.equal(page.title, 'Residential Interior Design Nottingham | Own.');
  assert.equal(page.description, 'A personal residential design service from our Nottingham studio.');
  assert.deepEqual(page.headings, ['Shaped around you.', 'Guiding Principles']);
  assert.match(page.text, /Good design starts with listening/);
  assert.doesNotMatch(page.text, /secretTracking|color:red/);
});

test('website facts keep the price, location and real project names', () => {
  assert.equal(sitePrice(snapshot)?.pounds, 295);
  assert.match(sitePrice(snapshot)?.label ?? '', /from £295 per room/);
  assert.equal(sitePrice(null), null);
  assert.equal(siteLocation(snapshot), 'Nottingham');
  assert.equal(siteLocation(null), null);
  assert.deepEqual(siteProjectNames(snapshot), ['La Perla', 'The Well Apartments', 'Links of London']);
});

test('the Desk picks three streams and a commercial goal adds LinkedIn', () => {
  assert.deepEqual(recommendChannels('Book three consultations', 'selected_work'),
    ['instagram', 'pinterest', 'facebook']);
  assert.deepEqual(recommendChannels('Win two retail fit-outs', 'commercial'),
    ['linkedin', 'instagram', 'facebook']);
  assert.deepEqual(recommendChannels('Sell the online room design', 'edesign'),
    ['instagram', 'pinterest', 'facebook']);
});

test('a commercial goal ranks the commercial campaign shape first', () => {
  const rank = (goal: string) => rankCampaignAngles({ goal, audience: '', notes: '', projects: [], site: null })[0];
  assert.equal(rank('Win retail and hospitality fit-outs'), 'commercial');
  assert.equal(rank('Design one bedroom online'), 'edesign');
  assert.equal(rank('A portfolio campaign for our finished rooms'), 'selected_work');
  assert.equal(isSocialStream('instagram'), true);
  assert.equal(isSocialStream('email'), false);
  assert.equal(isCampaignAngle('edesign'), true);
  assert.equal(isCampaignAngle('discount'), false);
  assert.ok(campaignAngles.selected_work.beats.length >= 5);
});

test('a plan covers every chosen stream with dated posts and copy', () => {
  const plan = buildSocialPlan({
    goal: 'Book three January consultations for whole-home projects',
    audience: '', notes: '', channels: [], angle: null,
    startOn: '2026-12-15', weeks: 4,
    projects: ['Japandi Bedroom'], site: snapshot
  });
  assert.equal(plan.autoChannels, true);
  assert.equal(plan.autoAngle, true);
  assert.equal(plan.angle, 'selected_work');
  assert.deepEqual(plan.streams.map((stream) => stream.id), ['instagram', 'pinterest', 'facebook']);
  assert.equal(plan.posts.length, 12);
  assert.equal(plan.postCount, 12);
  assert.equal(plan.startsOn, '2026-12-15');
  assert.equal(plan.endsOn, '2027-01-11');
  assert.ok(plan.posts.every((post) => post.date >= plan.startsOn && post.date <= plan.endsOn));
  for (const stream of plan.streams) {
    assert.equal(plan.posts.filter((post) => post.channel === stream.id).length, 4);
    assert.match(stream.cadence, /One post each week for 4 weeks/);
  }

  const first = plan.posts[0]!;
  assert.equal(first.date, '2026-12-16');
  assert.match(first.caption, /Which room in your home would you change first\?/);
  assert.match(first.caption, /Save this for your next project/);
  assert.match(first.imagePrompt, /No people, no text, no logos/);
  assert.match(first.imagePrompt, /4:5 vertical/);
  assert.match(first.videoPrompt, /Six seconds, 4:5 vertical/);
  assert.match(first.firstComment, /^See the full detail: https:\/\/www\.own-id\.co\.uk\/work$/);
  assert.ok(first.altText.length > 10 && first.altText.endsWith('.'));
  assert.ok(first.hashtags.includes('#interiordesign'));
  assert.match(first.assetNote, /Japandi Bedroom/);
  assert.equal(plan.streams[0]!.reason.length > 20, true);
  assert.ok(plan.facts.some((fact) => fact.includes('£295')));
  assert.ok(plan.facts.some((fact) => fact.includes('Website read: 3')));
  assert.equal(plan.siteRead, true);
  assert.equal(plan.sitePages.length, 3);
  assert.equal(plan.ideas.length, 3);
  assert.ok(plan.posts.every((post) =>
    !/\{\{|undefined|null/.test([post.caption, post.firstComment, post.imagePrompt, post.videoPrompt].join(' '))));
  assert.equal(planDate('2026-12-16'), 'Wed 16 Dec');
});

test('an explicit choice is kept and the other shapes are offered', () => {
  const plan = buildSocialPlan({
    goal: 'Win two retail fit-outs', audience: '', notes: '', channels: ['linkedin', 'instagram'],
    angle: 'commercial', startOn: '2027-01-04', weeks: 2, projects: [], site: null
  });
  assert.equal(plan.autoAngle, false);
  assert.equal(plan.autoChannels, false);
  assert.deepEqual(plan.streams.map((stream) => stream.id), ['linkedin', 'instagram']);
  assert.equal(plan.posts.length, 4);
  assert.ok(plan.streams.every((stream) => stream.reason.startsWith('You chose')));
  assert.equal(plan.ideas.length, 3);
  assert.ok(!plan.ideas.some((idea) => idea.id === 'commercial'));
  assert.equal(plan.facts[0],
    'The own website could not be read. The plan uses the studio profile and your note.');
  assert.equal(plan.posts[0]!.channel, 'linkedin');
  assert.match(plan.posts[0]!.firstComment, /^More on the service: https:\/\/www\.own-id\.co\.uk\/commercial$/);
  assert.equal(plan.posts[0]!.hashtags, '#commercialinteriors #retaildesign #hospitalitydesign');
  assert.ok(plan.posts[1]!.hashtags.includes('#interiordesign'));
});

test('a website price appears in the eDesign invitation', () => {
  const plan = buildSocialPlan({
    goal: 'Sell one-room online design', audience: '', notes: '', channels: ['instagram'],
    angle: 'edesign', startOn: '2027-02-01', weeks: 6, projects: [], site: snapshot
  });
  const invite = plan.posts.find((post) => post.caption.includes('fixed fee and works across the UK'));
  assert.ok(invite);
  assert.match(invite.caption, /eDesign starts from £295 per room\./);
  assert.equal(plan.posts.filter((post) => post.caption.includes('eDesign starts')).length, 1);
});
