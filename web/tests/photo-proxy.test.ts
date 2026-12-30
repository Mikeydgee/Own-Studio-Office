import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { isPublicAddress } from '../lib/client-portal.ts';
import {
  createPinnedLookup, fetchPublicImage, PHOTO_MAX_BYTES, readCappedBody, type PinnedResponse
} from '../lib/pinned-image.ts';

class FakeResponse extends EventEmitter implements PinnedResponse {
  statusCode: number;
  headers: Record<string, string | string[] | undefined>;
  complete = true;
  destroyed = false;
  constructor(statusCode: number, headers: Record<string, string>) {
    super();
    this.statusCode = statusCode;
    this.headers = headers;
  }
  destroy() {
    this.destroyed = true;
    this.complete = false;
  }
}

test('SP-04: blocked address table covers private, transition and special-purpose ranges', () => {
  const blocked = [
    '127.0.0.1', '10.0.0.1', '172.31.255.255', '192.168.0.1', '169.254.169.254', '100.64.0.1',
    '0.0.0.6', '192.0.0.8', '192.0.2.1', '198.51.100.7', '203.0.113.9', '198.18.0.1',
    '224.0.0.1', '240.0.0.1', '255.255.255.255',
    '::', '::1', 'fc00::1', 'fd00:1::1', 'fe80::1', 'fec0::1', 'ff02::1',
    '64:ff9b::7f00:1', '64:ff9b:1::1', '2002:7f00:1::1', '2001:0:4136:e378:8000:63bf:3fff:fdd2',
    '2001:2::1', '2001:db8::1', '3fff::1', '100::1', '2001:10::1', '2001:20::1',
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::127.0.0.1', '::ffff:10.0.0.1', 'not-an-address', '1.2.3', '1.2.3.256', ''
  ];
  for (const address of blocked) assert.equal(isPublicAddress(address), false, address);
  const allowed = [
    '8.8.8.8', '1.1.1.1', '93.184.216.34', '2606:4700:4700::1111', '2001:4860:4860::8888',
    '::ffff:8.8.8.8', '::ffff:808:808', '2a00:1450:4009:81f::200e'
  ];
  for (const address of allowed) assert.equal(isPublicAddress(address), true, address);
});

test('SP-04: the second DNS answer is ignored and the connection stays pinned to the validated address', async () => {
  const lookup = createPinnedLookup('93.184.216.34', 4) as (host: string, options: unknown, cb: (...args: unknown[]) => void) => void;
  const single = await new Promise<unknown[]>((resolve) => lookup('images.example.test', {}, (...args) => resolve(args)));
  assert.deepEqual(single, [null, '93.184.216.34', 4]);
  const all = await new Promise<unknown[]>((resolve) => lookup('images.example.test', { all: true }, (...args) => resolve(args)));
  assert.deepEqual(all, [null, [{ address: '93.184.216.34', family: 4 }]]);

  let resolutions = 0;
  let seenLookup: unknown;
  const response = new FakeResponse(200, { 'content-type': 'image/jpeg' });
  const result = await fetchPublicImage('https://images.example.test/photo.jpg', {
    resolve: async () => {
      resolutions += 1;
      // A rebinding resolver would return a private address on any second call.
      return resolutions === 1 ? [{ address: '93.184.216.34', family: 4 }] : [{ address: '127.0.0.1', family: 4 }];
    },
    request: (_url, options, onResponse) => {
      seenLookup = options.lookup;
      const req = new EventEmitter() as EventEmitter & { end: () => void };
      req.end = () => {
        onResponse(response);
        response.emit('data', Buffer.from([0xff, 0xd8, 0xff]));
        response.emit('end');
      };
      return req;
    }
  });
  assert.equal(resolutions, 1, 'DNS is resolved exactly once before connecting');
  assert.deepEqual(result, { bytes: Buffer.from([0xff, 0xd8, 0xff]), type: 'image/jpeg' });
  const pinned = await new Promise<unknown[]>((resolve) =>
    (seenLookup as (host: string, options: unknown, cb: (...args: unknown[]) => void) => void)('images.example.test', {}, (...args) => resolve(args)));
  assert.deepEqual(pinned, [null, '93.184.216.34', 4], 'the socket lookup returns only the validated IP');

  // Any private answer in the set refuses the fetch before a request is made.
  let requested = false;
  assert.equal(await fetchPublicImage('https://images.example.test/photo.jpg', {
    resolve: async () => [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.5', family: 4 }],
    request: () => { requested = true; throw new Error('must not connect'); }
  }), null);
  assert.equal(requested, false);
});

test('SP-04: oversize bodies abort while streaming and non-image or redirect responses are refused', async () => {
  const streaming = new FakeResponse(200, { 'content-type': 'image/png' });
  const pending = new Promise<Buffer | null>((resolve) => readCappedBody(streaming, 10, resolve));
  streaming.emit('data', Buffer.alloc(6));
  streaming.emit('data', Buffer.alloc(6));
  assert.equal(await pending, null);
  assert.equal(streaming.destroyed, true, 'response is destroyed as soon as the cap is exceeded');
  streaming.emit('data', Buffer.alloc(4));
  streaming.emit('end');

  const declared = new FakeResponse(200, { 'content-type': 'image/png', 'content-length': String(PHOTO_MAX_BYTES + 1) });
  assert.equal(await new Promise<Buffer | null>((resolve) => readCappedBody(declared, PHOTO_MAX_BYTES, resolve)), null);
  assert.equal(declared.destroyed, true, 'declared content-length over the cap is refused before reading');

  const run = async (status: number, headers: Record<string, string>, chunks: Buffer[]) => {
    const res = new FakeResponse(status, headers);
    return await fetchPublicImage('https://images.example.test/p.jpg', {
      resolve: async () => [{ address: '93.184.216.34', family: 4 }],
      maxBytes: 8,
      request: (_url, _options, onResponse) => {
        const req = new EventEmitter() as EventEmitter & { end: () => void };
        req.end = () => {
          onResponse(res);
          for (const chunk of chunks) res.emit('data', chunk);
          res.emit('end');
        };
        return req;
      }
    });
  };
  assert.equal(await run(200, { 'content-type': 'text/html' }, [Buffer.from('<html>')]), null);
  assert.equal(await run(302, { 'content-type': 'image/png', location: 'https://169.254.169.254/' }, []), null);
  assert.equal(await run(200, { 'content-type': 'image/png' }, [Buffer.alloc(5), Buffer.alloc(5)]), null, 'streamed cap enforced');
  assert.deepEqual(await run(200, { 'content-type': 'image/png' }, [Buffer.alloc(4)]),
    { bytes: Buffer.alloc(4), type: 'image/png' });
  assert.equal(await fetchPublicImage('http://images.example.test/p.jpg', {
    resolve: async () => [{ address: '93.184.216.34', family: 4 }]
  }), null, 'plain HTTP is refused');
});
