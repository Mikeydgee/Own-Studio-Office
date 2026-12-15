import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { pagePolicy, sampleEnabled } from '../lib/web-security.ts';

test('the sample is development-only and excluded when real auth is configured', () => {
  assert.equal(sampleEnabled('development', 'true', false), true);
  assert.equal(sampleEnabled('development', 'true', true), false);
  assert.equal(sampleEnabled('production', 'true', false), false);
  assert.equal(sampleEnabled('development', undefined, false), false);
});

test('production scripts require the request nonce and allow neither inline scripts nor eval', () => {
  const production = pagePolicy('exampleNonce', false);
  const scripts = production.split('; ').find((rule) => rule.startsWith('script-src'));
  assert.equal(scripts, "script-src 'self' 'nonce-exampleNonce' 'strict-dynamic'");
  assert.match(production, /frame-ancestors 'none'/);
  assert.match(pagePolicy('devNonce', true), /script-src[^;]*unsafe-eval/);
});

test('policy keeps objects, frames and production eval closed and Turnstile opens only when enabled', () => {
  const production = pagePolicy('n', false);
  assert.match(production, /object-src 'none'/);
  assert.match(production, /base-uri 'self'/);
  assert.match(production, /form-action 'self'/);
  assert.doesNotMatch(production, /unsafe-eval/);
  assert.doesNotMatch(production, /challenges\.cloudflare\.com/);
  const turnstile = pagePolicy('n', false, undefined, true);
  assert.match(turnstile, /script-src[^;]*challenges\.cloudflare\.com/);
  assert.match(turnstile, /frame-src https:\/\/challenges\.cloudflare\.com/);
});

test('security headers include opener and resource isolation', async () => {
  const config = await readFile(new URL('../next.config.ts', import.meta.url), 'utf8');
  assert.match(config, /Cross-Origin-Opener-Policy', value: 'same-origin'/);
  assert.match(config, /Cross-Origin-Resource-Policy', value: 'same-origin'/);
  assert.match(config, /X-Frame-Options', value: 'DENY'/);
});
