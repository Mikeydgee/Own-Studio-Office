import assert from 'node:assert/strict';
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
