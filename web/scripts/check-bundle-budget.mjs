#!/usr/bin/env node
// Enforce the public-route client payload budget on a production build.
// Run automatically after `next build` (postbuild) or directly:
//   node scripts/check-bundle-budget.mjs
// Reads the built client-reference manifests and sums gzip-9 bytes for each
// route's JS chunks, the shared root runtime chunks and any CSS the route
// references. Public routes must stay within 200 KB gzip-9 (see
// docs/runbooks/performance-and-alerting.md).
import { existsSync, readFileSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nextDir = path.join(webRoot, '.next');
export const PUBLIC_BUDGET_KB = 200;
export const SIGNED_IN_BUDGET_KB = 400;
export const ROUTES = [
  { route: 'book', surface: 'public' },
  { route: 'answers', surface: 'public' },
  { route: 'privacy', surface: 'public' },
  { route: 'sign-in', surface: 'public' },
  { route: 'client/sign-in', surface: 'public' },
  { route: 'client/[token]', surface: 'public' },
  { route: 'booking/[token]', surface: 'public' },
  { route: 'sourcing/share/[token]', surface: 'public' },
  { route: 'accounts', surface: 'signed-in' }
];

export function gzipBytes(file) {
  return file.endsWith('.css') || file.endsWith('.js')
    ? gzipSync(readFileSync(file), { level: 9 }).length
    : 0;
}

export function routeFiles(manifestSource) {
  const files = new Set();
  for (const match of manifestSource.matchAll(/p0\s*\+\s*"([^"]+)"/g)) files.add('/_next/static/chunks/' + match[1]);
  for (const match of manifestSource.matchAll(/p2\s*\+\s*"([^"]+)"/g)) files.add('/_next/static/chunks/' + match[1]);
  for (const match of manifestSource.matchAll(/static\/chunks\/[^"']+\.css/g)) files.add('/_next/' + match[0]);
  return [...files];
}

export function measureRoute(route) {
  const manifestPath = path.join(nextDir, 'server', 'app', route, 'page_client-reference-manifest.js');
  if (!existsSync(manifestPath)) return { route, error: 'missing client manifest (run next build first)' };
  const buildManifestPath = path.join(nextDir, 'build-manifest.json');
  const rootFiles = existsSync(buildManifestPath)
    ? (JSON.parse(readFileSync(buildManifestPath, 'utf8')).rootMainFiles ?? []).map((file) => '/_next/' + file)
    : [];
  const manifestSource = readFileSync(manifestPath, 'utf8');
  const files = new Set([...routeFiles(manifestSource), ...rootFiles]);
  let bytes = 0;
  let count = 0;
  for (const file of files) {
    const diskPath = path.join(nextDir, file.replace(/^\/_next\//, ''));
    if (!existsSync(diskPath) || !statSync(diskPath).isFile()) continue;
    bytes += gzipBytes(diskPath);
    count += 1;
  }
  return { route, bytes, count, kb: Math.round((bytes / 1024) * 10) / 10 };
}

export function checkBudgets(results) {
  const failures = [];
  for (const result of results) {
    if (result.error) { failures.push(`${result.route}: ${result.error}`); continue; }
    const limit = result.surface === 'public' ? PUBLIC_BUDGET_KB : SIGNED_IN_BUDGET_KB;
    if (result.kb > limit) failures.push(`${result.route}: ${result.kb} KB gzip-9 exceeds ${limit} KB budget`);
  }
  return failures;
}

function main() {
  const results = ROUTES.map(({ route, surface }) => ({ ...measureRoute(route), surface }));
  for (const result of results) {
    console.log(`${result.route.padEnd(16)} ${result.error ?? `${String(result.kb).padStart(6)} KB gzip-9 (${result.count} files)`}`);
  }
  const failures = checkBudgets(results);
  if (failures.length) {
    for (const failure of failures) console.error('BUNDLE BUDGET FAIL: ' + failure);
    process.exit(1);
  }
  console.log(`Bundle budgets pass: public routes <= ${PUBLIC_BUDGET_KB} KB, signed-in routes <= ${SIGNED_IN_BUDGET_KB} KB gzip-9.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
