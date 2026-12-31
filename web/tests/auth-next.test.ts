import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mfaPath, normalizeSignInEmail, requestedNext, safeNextPath, signInPath, withLocationHash } from '../lib/auth-next.ts';

test('a deep link survives sign-in and MFA with its query string', () => {
  const target = '/projects/123?portal=created#client-portal';
  assert.equal(safeNextPath(target), target);
  assert.equal(signInPath(target, 'sent'), '/sign-in?status=sent&next=%2Fprojects%2F123%3Fportal%3Dcreated%23client-portal');
  assert.equal(mfaPath(target), '/mfa?next=%2Fprojects%2F123%3Fportal%3Dcreated%23client-portal');
  assert.equal(requestedNext(`/mfa?next=${encodeURIComponent(target)}`), target);
});

test('the home page and missing targets add no next parameter', () => {
  assert.equal(signInPath('/'), '/sign-in');
  assert.equal(signInPath(undefined, 'code'), '/sign-in?status=code');
  assert.equal(mfaPath('/'), '/mfa');
  assert.equal(requestedNext('/'), '/');
});

test('off-site, auth-loop and API targets fall back to the home page', () => {
  for (const bad of ['//evil.example', 'https://evil.example/growth', '/\\evil.example', 'growth', '/sign-in', '/mfa?next=/growth', '/api/export', '/%5C%5Cevil.example']) {
    assert.equal(safeNextPath(bad), '/', String(bad));
  }
  assert.equal(safeNextPath('/growth next'), '/growth%20next');
  assert.equal(requestedNext('/sign-in?next=/growth'), '/');
  assert.equal(requestedNext('/mfa?next=//evil.example'), '/');
});

test('the verify step keeps a normalised email and use-another-email clears it', () => {
  assert.equal(normalizeSignInEmail('  Alex@Example.COM '), 'alex@example.com');
  assert.equal(normalizeSignInEmail('not-an-email'), null);
  assert.equal(normalizeSignInEmail(''), null);
  assert.equal(signInPath('/growth', 'sent', ' Alex@Example.COM '), '/sign-in?status=sent&next=%2Fgrowth&email=alex%40example.com');
  assert.equal(signInPath('/growth', 'sent', 'bad'), '/sign-in?status=sent&next=%2Fgrowth');
  assert.equal(signInPath('/growth'), '/sign-in?next=%2Fgrowth');
});

test('the browser fragment stays on the same validated page', () => {
  assert.equal(withLocationHash('/projects/123?portal=1', '#decisions'), '/projects/123?portal=1#decisions');
  assert.equal(withLocationHash('/projects/123#review', '#decisions'), '/projects/123#review');
  for (const bad of ['#\\\\evil.example', '#a\u0000b', '#a\nb']) {
    assert.equal(withLocationHash('/projects/123', bad), '/projects/123');
  }
  for (const bad of ['decisions', '#', '']) {
    assert.equal(withLocationHash('/projects/123', bad), '/projects/123', bad);
  }
  assert.equal(withLocationHash('https://evil.example/x', '#decisions'), '/#decisions');
});

test('dot segments cannot normalize into an off-site redirect', () => {
  for (const bad of ['/..//evil.example', '/%2e%2e//evil.example', '/%2E%2E//evil.example', '/a/..//evil.example']) {
    assert.equal(safeNextPath(bad), '/', bad);
    assert.equal(requestedNext(`/mfa?next=${encodeURIComponent(bad)}`), '/', bad);
  }
  assert.equal(safeNextPath('/projects/../growth'), '/growth');
});
