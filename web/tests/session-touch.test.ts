import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sessionTouchPayload } from '../lib/session-touch.ts';

test('session touch reads the forwarded address and trusts location only on Vercel', () => {
  const headers: Record<string, string> = {
    'user-agent': 'Mozilla/5.0 Test',
    'x-forwarded-for': '203.0.113.5, 10.0.0.1',
    'x-vercel-ip-city': 'New%20York',
    'x-vercel-ip-country-region': 'NY',
    'x-vercel-ip-country': 'US'
  };
  const get = (name: string) => headers[name];
  assert.deepEqual(sessionTouchPayload(get, true), {
    p_user_agent: 'Mozilla/5.0 Test',
    p_ip: '203.0.113.5',
    p_city: 'New York',
    p_region: 'NY',
    p_country: 'US'
  });
  assert.deepEqual(sessionTouchPayload(get, false), {
    p_user_agent: 'Mozilla/5.0 Test',
    p_ip: '203.0.113.5',
    p_city: '',
    p_region: '',
    p_country: ''
  });
});

test('session touch keeps a malformed encoded place, falls back to real IP, and caps nothing with null headers', () => {
  const headers: Record<string, string> = {
    'x-real-ip': '198.51.100.9',
    'x-vercel-ip-city': '%E0%A4%A'
  };
  const payload = sessionTouchPayload((name) => headers[name], true);
  assert.equal(payload.p_ip, '198.51.100.9');
  assert.equal(payload.p_city, '%E0%A4%A');
  assert.equal(payload.p_user_agent, '');
  const empty = sessionTouchPayload(() => null, false);
  assert.deepEqual(empty, { p_user_agent: '', p_ip: '', p_city: '', p_region: '', p_country: '' });
});
