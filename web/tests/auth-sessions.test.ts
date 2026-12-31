import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupSessionsByRecency, parseUserAgent, passkeyErrorMessage, sessionDevice, sessionPlace, sessionRecency } from '../lib/auth-sessions.ts';
import { fromBase64Url, prepareCreationOptions, prepareRequestOptions, registrationCredential, toBase64Url } from '../lib/webauthn.ts';

test('session labels name the common devices, browsers and places', () => {
  assert.deepEqual(parseUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'),
    { device: 'Phone', browser: 'Safari', os: 'iPhone' });
  assert.deepEqual(parseUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0'),
    { device: 'Computer', browser: 'Edge', os: 'Windows' });
  assert.deepEqual(parseUserAgent('Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36'),
    { device: 'Phone', browser: 'Chrome', os: 'Android' });
  assert.deepEqual(parseUserAgent('Mozilla/5.0 (Linux; Android 15; Pixel Tablet) AppleWebKit/537.36 Chrome/131.0 Safari/537.36'),
    { device: 'Tablet', browser: 'Chrome', os: 'Android' });
  assert.equal(sessionDevice({ user_agent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36' }), 'Chrome on macOS');
  assert.equal(sessionDevice({ user_agent: '' }), 'Unknown device');
  assert.equal(sessionPlace({ city: 'London', region: 'England', country: 'GB' }), 'London, England, GB');
  assert.equal(sessionPlace({ city: 'New%20York', region: null, country: 'US' }), 'New York, US');
  assert.equal(sessionPlace({ city: null, region: '', country: null }), 'Location not recorded');
});

test('passkey errors become plain guidance without provider detail', () => {
  assert.match(passkeyErrorMessage({ code: 'passkey_disabled' }), /not switched on/);
  assert.match(passkeyErrorMessage({ code: 'webauthn_credential_exists' }), /already saved/);
  assert.match(passkeyErrorMessage({ name: 'NotAllowedError' }), /closed or timed out/);
  assert.match(passkeyErrorMessage({ code: 'something_internal', message: 'secret detail' }), /could not finish/);
});

test('WebAuthn options decode base64url and credentials encode back', () => {
  const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255]);
  assert.equal(toBase64Url(bytes), 'AAEC-vv8_f7_');
  assert.deepEqual(Array.from(fromBase64Url('AAEC-vv8_f7_')), Array.from(bytes));

  const creation = prepareCreationOptions({
    challenge: 'AQID', rp: { id: 'desk.example', name: 'Studio Desk' },
    user: { id: 'BAUG', name: 'owner@example.com', displayName: 'Owner' },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
    excludeCredentials: [{ id: 'BwgJ', type: 'public-key', transports: ['internal'] }]
  });
  assert.deepEqual(Array.from(new Uint8Array(creation.challenge as ArrayBuffer)), [1, 2, 3]);
  assert.deepEqual(Array.from(new Uint8Array(creation.user.id as ArrayBuffer)), [4, 5, 6]);
  assert.deepEqual(Array.from(new Uint8Array(creation.excludeCredentials?.[0]?.id as ArrayBuffer)), [7, 8, 9]);

  const request = prepareRequestOptions({ challenge: 'CgsM', allowCredentials: [{ id: 'DQ4P', type: 'public-key' }] });
  assert.deepEqual(Array.from(new Uint8Array(request.challenge as ArrayBuffer)), [10, 11, 12]);
  assert.deepEqual(Array.from(new Uint8Array(request.allowCredentials?.[0]?.id as ArrayBuffer)), [13, 14, 15]);

  const registered = registrationCredential({
    id: 'credential-id', rawId: new Uint8Array([1, 2]).buffer, type: 'public-key',
    response: {
      clientDataJSON: new Uint8Array([3, 4]).buffer, attestationObject: new Uint8Array([5, 6]).buffer,
      getTransports: () => ['internal', 'hybrid']
    },
    getClientExtensionResults: () => ({}), authenticatorAttachment: 'platform'
  } as unknown as PublicKeyCredential);
  assert.equal(registered.id, 'credential-id');
  assert.equal(registered.rawId, 'AQI');
  assert.deepEqual((registered.response as Record<string, unknown>).transports, ['internal', 'hybrid']);
  assert.equal((registered.response as Record<string, unknown>).attestationObject, 'BQY');
});

test('sessions group by recency with missing dates in Older', () => {
  const now = new Date('2026-12-15T12:00:00Z');
  const sessions = [
    { created_at: '2026-12-15T09:00:00Z', last_active_at: '2026-12-15T11:00:00Z', tag: 'today' },
    { created_at: '2026-12-10T09:00:00Z', last_active_at: '2026-12-12T10:00:00Z', tag: 'week' },
    { created_at: '2026-11-01T09:00:00Z', last_active_at: '2026-11-02T10:00:00Z', tag: 'older' },
    { created_at: 'bad', last_active_at: null, tag: 'bad' }
  ];
  assert.equal(sessionRecency(sessions[0], now), 'today');
  assert.equal(sessionRecency(sessions[1], now), 'week');
  assert.equal(sessionRecency(sessions[2], now), 'older');
  assert.equal(sessionRecency(sessions[3], now), 'older');
  const grouped = groupSessionsByRecency(sessions, now);
  assert.deepEqual(grouped.map((group) => [group.key, group.label, group.sessions.map((row) => row.tag)]), [
    ['today', 'Today', ['today']],
    ['week', 'This week', ['week']],
    ['older', 'Older', ['older', 'bad']]
  ]);
  assert.deepEqual(groupSessionsByRecency([], now), []);
});
