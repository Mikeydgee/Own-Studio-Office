import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { bookingSlots, raceTimeout } from '../lib/booking.ts';
import { CALENDAR_AVAILABILITY_TIMEOUT_MS, finishBookingAvailability } from '../lib/booking-availability-core.ts';
import { createTiming, serverTimingHeader } from '../lib/server-timing.ts';

const read = (path: string) => readFile(new URL(path, import.meta.url), 'utf8');

test('public and auth routes use the lightweight AuthShell without the workspace shell', async () => {
  const [authShell, routes] = await Promise.all([
    read('../app/auth-shell.tsx'),
    Promise.all([
      '../app/book/page.tsx',
      '../app/sign-in/page.tsx',
      '../app/mfa/page.tsx',
      '../app/booking/[token]/page.tsx',
      '../app/client/[token]/page.tsx',
      '../app/client/projects/page.tsx',
      '../app/client/projects/[id]/page.tsx',
      '../app/client/sign-in/page.tsx',
      '../app/sourcing/share/[token]/page.tsx'
    ].map(read))
  ]);
  assert.doesNotMatch(authShell, /from ['"][^'"]*shell['"]/);
  for (const blocked of ['quick-add', 'AppChrome', 'workspace-return', 'register-studio-worker', 'notifications/notice-bar', 'sessionClient', 'supabase']) {
    assert.doesNotMatch(authShell, new RegExp(blocked), `auth-shell must not import ${blocked}`);
  }
  for (const source of routes) {
    assert.match(source, /from '(?:\.\.\/)+auth-shell'/);
    assert.doesNotMatch(source, /import \{[^}]*AuthShell[^}]*\} from '(?:\.\.\/)+shell'/);
  }
});

test('workspace-only CSS loads with the shell, not on every public route', async () => {
  const [layout, shell] = await Promise.all([read('../app/layout.tsx'), read('../app/shell.tsx')]);
  assert.match(layout, /import '\.\/studio\.css'/);
  assert.match(layout, /import '\.\/today\/quiet-desk\.css'/);
  for (const workspaceOnly of ['business-loop.css', 'daybook/daybook.css', 'daybook/app.css']) {
    assert.doesNotMatch(layout, new RegExp(workspaceOnly.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.match(shell, new RegExp(workspaceOnly.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.match(layout, /preload\('\/cormorant-garamond\.woff2'/);
});

test('auth checks are request-memoised and session touch runs after the response', async () => {
  const [access, schedule] = await Promise.all([read('../lib/access.ts'), read('../lib/session-touch-schedule.ts')]);
  assert.match(access, /const readMember = cache\(/);
  assert.match(access, /const memberSession = cache\(/);
  assert.match(access, /scheduleSessionTouch\(session\.db\)/);
  assert.doesNotMatch(access, /await recordSessionTouch\(/);
  assert.match(access, /from '\.\/session-touch-schedule'/);
  assert.match(schedule, /export function scheduleSessionTouch/);
  assert.match(schedule, /after\(\(\) => recordSessionTouch\(db\)\)/);
});

test('the shell reuses the request-cached claims instead of repeating auth.getClaims', async () => {
  const [access, shell] = await Promise.all([read('../lib/access.ts'), read('../app/shell.tsx')]);
  assert.match(access, /export const currentClaims = cache\(/);
  assert.match(access, /export async function currentAccount\(\)/);
  assert.match(access, /const session = await currentClaims\(\)/);
  assert.doesNotMatch(shell, /auth\.getClaims\(\)/);
  assert.doesNotMatch(shell, /from '\.\.\/lib\/supabase'/);
  assert.match(shell, /await currentAccount\(\)/);
});

test('Server-Timing spans are formatted safely and the book page records them', async () => {
  assert.equal(serverTimingHeader([{ name: 'book', ms: 42.55 }, { name: 'diary', ms: -3 }]), 'book;dur=42.6, diary;dur=0');
  assert.equal(serverTimingHeader([{ name: 'a"b\n', ms: 1.2, description: 'x"y' }]), 'ab;dur=1.2;desc="x y"');
  assert.equal(serverTimingHeader([]), '');
  const timing = createTiming();
  timing.start('load');
  const span = timing.end('load', 'first');
  assert.ok(span && span.ms >= 0);
  assert.match(timing.header(), /^load;dur=\d/);
  const page = await read('../app/book/page.tsx');
  assert.match(page, /createTiming\(\)/);
  assert.match(page, /timing\.start\('closures'\)/);
  assert.match(page, /timing\.start\('diary'\)/);
  assert.match(page, /timing\.start\('calendar'\)/);
  assert.match(page, /\[server-timing\] \/book/);
});

test('proxy headers cover the accounts and auxiliary workspace routes', async () => {
  const proxy = await read('../proxy.ts');
  for (const route of ["'/accounts'", "'/integrations/:path*'", "'/work/:path*'", "'/ask'", "'/approvals'", "'/team'", "'/studio/:path*'"]) {
    assert.ok(proxy.includes(route), `proxy matcher includes ${route}`);
  }
});

test('a hung booking dependency settles within the 2 second calendar deadline', async () => {
  assert.ok(CALENDAR_AVAILABILITY_TIMEOUT_MS <= 2000);
  const started = Date.now();
  await assert.rejects(raceTimeout(new Promise(() => {}), 25), /Timed out/);
  assert.ok(Date.now() - started < 1000, 'race rejects promptly');
  assert.equal(await raceTimeout(Promise.resolve('ok'), 50), 'ok');
});

test('booking availability overlaps diary and calendar results without hiding a diary failure', () => {
  const now = new Date('2027-03-01T09:00:00Z');
  const slots = bookingSlots(now, 7).slice(0, 3);
  assert.ok(slots.length === 3);
  const busy = { busy: [{ start: slots[1].start, end: new Date(Date.parse(slots[1].start) + 30 * 60_000).toISOString() }], calendar: 'checked' as const };

  const unavailable = finishBookingAvailability(slots, { booked: [], diary: 'unavailable' }, busy);
  assert.deepEqual(unavailable, { available: [], calendar: 'not_checked', diary: 'unavailable' });

  const checked = finishBookingAvailability(slots, { booked: [slots[0].start], diary: 'ok' }, busy);
  assert.deepEqual(checked.available.map((slot) => slot.start), [slots[2].start]);
  assert.equal(checked.calendar, 'checked');

  const calendarDown = finishBookingAvailability(slots, { booked: [], diary: 'ok' }, { busy: [], calendar: 'unavailable' });
  assert.equal(calendarDown.available.length, 3);
  assert.equal(calendarDown.calendar, 'unavailable');
});

test('book page starts closures, diary and calendar reads before it awaits any of them', async () => {
  const page = await read('../app/book/page.tsx');
  assert.match(page, /const closures = loadBookingClosures\(/);
  assert.match(page, /const diary = readBookingDiary\(range\)/);
  assert.match(page, /const calendar = readBookingCalendar\(range\)/);
  assert.match(page, /await Promise\.all\(\[closures, diary, calendar\]\)/);
  const bookPage = page.slice(page.indexOf('export default async function BookPage'));
  assert.ok(bookPage.indexOf('const diary = readBookingDiary') < bookPage.indexOf('<Suspense fallback='), 'diary read starts before the shell streams');
  assert.ok(bookPage.indexOf('const calendar = readBookingCalendar') < bookPage.indexOf('<Suspense fallback='), 'calendar read starts before the shell streams');
  assert.match(page, /<Suspense fallback=/);
  const today = await read('../app/today/TodayScreen.tsx');
  // Every rail decision ships its sheet in the page so arrows and rail clicks
  // switch in place instead of fetching or refreshing.
  assert.match(today, /async function TaskSheetContent/);
  assert.match(today, /content: <Suspense fallback=\{<SheetFallback \/>\}>/);
});
