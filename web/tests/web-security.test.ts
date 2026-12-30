import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { pagePolicy, sampleEnabled } from '../lib/web-security.ts';

test('the sample is development-only and excluded when real auth is configured', () => {
  assert.equal(sampleEnabled('development', 'true', false, undefined), true);
  assert.equal(sampleEnabled('development', 'true', true, undefined), false);
  assert.equal(sampleEnabled('production', 'true', false, undefined), false);
  assert.equal(sampleEnabled('production', 'true', true, 'production'), false);
  assert.equal(sampleEnabled('development', undefined, false, undefined), false);
});

test('the sample can open only on an explicitly enabled Vercel preview', () => {
  assert.equal(sampleEnabled('production', 'true', true, 'preview'), true);
  assert.equal(sampleEnabled('production', 'false', true, 'preview'), false);
  assert.equal(sampleEnabled('production', 'true', true, 'production'), false);
  assert.equal(sampleEnabled('production', 'true', true, undefined), false);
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

test('proxy matches every live route family that reads the return path', async () => {
  const proxy = await readFile(new URL('../proxy.ts', import.meta.url), 'utf8');
  for (const route of ['/approvals', '/team', '/studio/:path*', '/customers/:path*', '/follow-ups/:path*', '/finance/:path*', '/integrations/:path*']) {
    assert.ok(proxy.includes(`'${route}'`), route);
  }
});

test('security headers include opener and resource isolation', async () => {
  const config = await readFile(new URL('../next.config.ts', import.meta.url), 'utf8');
  assert.match(config, /Cross-Origin-Opener-Policy', value: 'same-origin'/);
  assert.match(config, /Cross-Origin-Resource-Policy', value: 'same-origin'/);
  assert.match(config, /X-Frame-Options', value: 'DENY'/);
});
