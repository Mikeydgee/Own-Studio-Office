import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const hooks = registerHooks({
  resolve(specifier, context, next) {
    return specifier === 'server-only' ? { url: 'data:text/javascript,', shortCircuit: true } : next(specifier, context);
  }
});
const { authorizeGoogleCalendar, googleCalendarConfig, googleCalendarFreeBusyScope, upcomingStudioCalendar } = await import('../lib/google-calendar.ts');
const { bookingBusy } = await import('../lib/calendar-booking.ts');
hooks.deregister();

test('Google consent stays read-only, calendar dates stay private and FreeBusy errors are not treated as free', async (t) => {
  const uid = '9f503c6b-17bc-4ccd-b560-367043349e11';
  const connector = 'google/studio-calendar';
  const id = 'studio-example@group.calendar.google.com';
  const oidc = `eyJhbGciOiJSUzI1NiJ9.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 1800 })).toString('base64url')}.fixture`;
  const env = { VERCEL: '1', VERCEL_ENV: 'production', VERCEL_TARGET_ENV: 'production', VERCEL_REGION: '',
    VERCEL_PROJECT_PRODUCTION_URL: 'desk.example.com', VERCEL_OIDC_TOKEN: oidc,
    STUDIO_GOOGLE_CALENDAR_CONNECTOR: connector, STUDIO_GOOGLE_CALENDAR_OWNER: uid, STUDIO_GOOGLE_CALENDAR_ID: id };
  const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  let consentUrl = 'https://connect.vercel.com/authorize/fixture';
  let freeBusyRequested = false;
  let freeBusyReply: unknown;
  const from = '2027-03-30T09:00:00Z';
  const to = '2027-03-30T17:00:00Z';
  const span = { start: '2027-03-30T10:00:00Z', end: '2027-03-30T11:00:00Z' };
  const listScope = 'https://www.googleapis.com/auth/calendar.events.owned.readonly';
  t.mock.method(globalThis, 'fetch', async (input: URL | string, init: RequestInit) => {
    const url = new URL(input);
    if (url.origin === 'https://api.vercel.com') {
      const body = JSON.parse(String(init.body));
      assert.deepEqual(body.subject, { type: 'user', id: uid });
      assert.equal(new Headers(init.headers).get('Authorization'), `Bearer ${oidc}`);
      if (url.pathname === `/v1/connect/authorize/${encodeURIComponent(connector)}`) {
        assert.deepEqual(body.scopes, [listScope, 'https://www.googleapis.com/auth/calendar.events.freebusy']);
        assert.equal(body.returnUrl, 'https://desk.example.com/integrations?calendar=returned');
        return Response.json({ url: consentUrl });
      }
      assert.equal(url.pathname, `/v1/connect/token/${encodeURIComponent(connector)}`);
      assert.deepEqual(body.scopes, [freeBusyRequested ? 'https://www.googleapis.com/auth/calendar.events.freebusy' : listScope]);
      return Response.json({ token: 'fixture-calendar-token', expiresAt: Date.now() + 120_000 });
    }
    assert.equal(url.origin, 'https://www.googleapis.com');
    if (url.pathname === '/calendar/v3/freeBusy') {
      assert.equal(init.method, 'POST');
      assert.deepEqual(JSON.parse(String(init.body)), {
        timeMin: from, timeMax: to, timeZone: 'Europe/London', items: [{ id }]
      });
      assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer fixture-calendar-token');
      return Response.json(freeBusyReply);
    }
    assert.equal(url.pathname, `/calendar/v3/calendars/${encodeURIComponent(id)}/events`);
    assert.equal(url.searchParams.get('fields'), 'items(id,summary,start,status,visibility)');
    assert.equal(url.searchParams.get('timeZone'), 'Europe/London');
    assert.equal(url.searchParams.get('singleEvents'), 'true');
    assert.equal(url.searchParams.get('eventTypes'), 'default');
    assert.equal(Date.parse(url.searchParams.get('timeMax')!) - Date.parse(url.searchParams.get('timeMin')!), 30 * 86_400_000);
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer fixture-calendar-token');
    assert.equal(init.cache, 'no-store');
    assert.equal(init.redirect, 'error');
    return Response.json({ items: [
      { id: 'visit', summary: 'Site visit', start: { dateTime: '2027-03-30T10:00:00+01:00' }, description: 'Internal notes', attendees: [{ email: 'client@example.com' }] },
      { id: 'handover', summary: 'Handover', start: { date: '2027-03-30' } },
      { id: '1', visibility: 'private', start: { date: '2027-03-31' } },
      { id: '2', visibility: 'confidential', start: { date: '2027-03-31' } },
      { id: '3', status: 'cancelled', start: { date: '2027-03-31' } },
      { id: '4', start: { date: '2027-02-30' } }
    ] });
  });

  const config = googleCalendarConfig();
  assert.ok(config);
  assert.equal(await authorizeGoogleCalendar(config), consentUrl);
  consentUrl = 'https://example.net/unknown-consent';
  await assert.rejects(authorizeGoogleCalendar(config), /Unexpected Google authorisation URL/);
  assert.deepEqual(await upcomingStudioCalendar(config), [
    { id: 'visit', title: 'Site visit', start: '2027-03-30T10:00:00+01:00', allDay: false },
    { id: 'handover', title: 'Handover', start: '2027-03-30', allDay: true }
  ]);
  freeBusyRequested = true;
  assert.equal(googleCalendarFreeBusyScope, 'https://www.googleapis.com/auth/calendar.events.freebusy');
  freeBusyReply = { calendars: { [id]: { busy: [span] } } };
  assert.deepEqual(await bookingBusy(config, from, to, true), [span]);
  freeBusyReply = { calendars: { [id]: { busy: [], errors: [] } } };
  assert.deepEqual(await bookingBusy(config, from, to, true), []);
  for (const reply of [
    { calendars: { [id]: { busy: [], errors: [{ reason: 'notFound' }] } } },
    { calendars: { other: { busy: [] } } },
    { calendars: { [id]: {} } },
    { calendars: { [id]: { busy: [null] } } },
    { calendars: { [id]: { busy: [{ start: '2027-03-30', end: span.end }] } } },
    { calendars: { [id]: { busy: [{ start: span.end, end: span.start }] } } },
    null
  ]) {
    freeBusyReply = reply;
    await assert.rejects(bookingBusy(config, from, to, true), /Calendar availability unavailable/);
  }
  process.env.STUDIO_GOOGLE_CALENDAR_ID = 'primary';
  assert.equal(googleCalendarConfig(), null);
  process.env.STUDIO_GOOGLE_CALENDAR_ID = id;
  process.env.VERCEL_TARGET_ENV = 'preview';
  assert.equal(googleCalendarConfig(), null);
});
