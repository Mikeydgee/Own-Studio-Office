'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const C = 'src/renderer/src/components/';

test('Connections: the app\'s own connections are one group, open, first, one line each in the mockup\'s order', () => {
  // Value: protects=the owner's grouped Connections design (connections-grouped-mockup.html, 2026-12-09); fails_when=a connection leaves the group, the order or default changes, or Claude connectors moves above it; why_new=new UI; seam=source pins; no_claim=pixel layout, checked by eye in Electron.
  const group = read(C + 'AppConnections.tsx');
  assert.match(group, /const \[open, setOpen\] = useState\(true\);/, 'open by default');
  const order = ['MailboxesSettings', 'GoogleSettings', 'IntegrationsRegistry scope="github"', 'WhatsAppSettings', 'IntegrationsRegistry scope="other"'].map((x) => group.indexOf(`<${x}`));
  assert.ok(order.every((i) => i > 0), 'every connection is a line');
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'Mailboxes, Google, GitHub, WhatsApp, Other services');
  const modal = read(C + 'SettingsModal.tsx');
  assert.ok(modal.indexOf('<AppConnections ') < modal.indexOf('<ClaudeConnectorsSettings />'), 'then Claude connectors');
  assert.doesNotMatch(modal, /<(MailboxesSettings|GoogleSettings|WhatsAppSettings|IntegrationsRegistry)\b/, 'none is left loose on the page');
  // The group names the app by interpolation (i18n-god-name keeps Michael out of locales).
  const en = JSON.parse(read('src/renderer/src/i18n/locales/en.json'));
  assert.equal(en.appConnections.title, '{{app}} connections');
  assert.match(group, /t\('appConnections\.title', \{ app: APP_NAME \}\)/);
});

test('Connections: a folded group or line hides its content (inline display must not beat hidden)', () => {
  // Value: protects=folding works; fails_when=a folded body keeps an inline display flex, which overrides the hidden attribute (seen in the first render, 2026-12-09); why_new=bug found while building; seam=source pins.
  for (const [f, re] of [['AppConnections.tsx', /hidden=\{!open\} style=\{\{ \.\.\.list, display: open \? 'flex' : 'none' \}\}/],
    ['GoogleSettings.tsx', /hidden=\{!open \|\| !accounts\.length\} style=\{\{ display: open && accounts\.length \? 'flex' : 'none'/]]) {
    assert.match(read(C + f), re, f);
  }
});

test('Connections: the header counts connected and needs you lines; Google counts only in a build that can use it', () => {
  // Value: protects=the group summary the owner reads folded; fails_when=a build without the Google key counts Google as connected, or needs you is dropped; why_new=new summary; seam=source pins.
  const group = read(C + 'AppConnections.tsx');
  assert.match(group, /\{ on: googleOn && google\.some\(\(a\) => a\.status === 'connected'\), needs: googleOn && /);
  assert.match(group, /<GoogleSettings focus=\{at\('google'\)\} onAvailable=\{setGoogleOn\} \/>/);
  assert.match(group, /needs > 0 && <>/);
  const google = read(C + 'GoogleSettings.tsx');
  assert.match(google, /available === false\s+\? <StatePill state="off">\{t\('google\.notInBuild'\)\}<\/StatePill>/, 'never connected next to not in this build');
  assert.match(google, /\? <StatePill state="off">\{t\('google\.kept'\)\}<\/StatePill>/, 'accounts are kept, faded');
});

test('Connections: GitHub has its own line, every other service is under Other services, and ids stay unique across both', () => {
  // Value: protects=the Integrations split; fails_when=a GitHub token MCP shows under Other services, or a new id can clash with one on the other line; why_new=new split; seam=source pins.
  const reg = read(C + 'IntegrationsRegistry.tsx');
  assert.match(reg, /return x\.kind === 'github' \|\| \(x\.kind === 'mcp' && isGitHubConnectorUrl\(x\.baseUrl\)\);/);
  assert.match(reg, /const inScope = \(x: \{ kind: IntegrationKind; baseUrl: string \}\): boolean => isGitHub\(x\) === \(scope === 'github'\);/);
  assert.match(reg, /const takenIds = allRecords\.map\(\(r\) => r\.id\);/);
  const places = read('src/shared/settingsPlaces.ts');
  assert.match(places, /'github': 'GitHub'/);
  assert.match(places, /'other-services': 'Other services'/);
});
