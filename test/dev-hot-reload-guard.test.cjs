'use strict';

/**
 * Dev only (2026-12-09): a hot swap of the window's stateful modules left two
 * copies running side by side, and an owner message sat in a queue no loop
 * delivered from. Each of them reloads the whole window instead.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const loadTs = require('./load-ts.cjs');

const MODULES = ['src/renderer/src/store/store.ts', 'src/renderer/src/hooks/useHive.ts', 'src/renderer/src/components/terminalPool.ts'];

test('the window\'s stateful modules reload the whole window on a hot update (dev only)', () => {
  // Value: protects=a code change under a running dev office can't split the queue from the loop that delivers it; fails_when=one of the three modules hot swaps in place again; why_new=a message to Michael sat undelivered for an hour after useHive.ts changed under the dev window; seam=none
  for (const p of MODULES) {
    const src = fs.readFileSync(path.resolve(__dirname, '..', p), 'utf8');
    assert.match(src, /^if \(import\.meta\.hot\) import\.meta\.hot\.accept\(\(\) => window\.location\.reload\(\)\);$/m, p);
  }
});

test('the test loader reads the dev guard as off, so these modules still load in tests', () => {
  // Value: protects=every test that loads a renderer module with the guard; fails_when=import.meta reaches the CommonJS loader; why_new=the guard is the first import.meta in renderer code; seam=none
  assert.doesNotThrow(() => loadTs('src/renderer/src/hooks/queueDelivery.ts'));
  assert.match(fs.readFileSync(path.resolve(__dirname, 'load-ts.cjs'), 'utf8'), /\.replace\(\/\\bimport\\\.meta\\\.hot\\b\/g, 'undefined'\)/);
});
