'use strict';

/**
 * WhatsApp setup in Settings (docs/designs/whatsapp-setup-review.md): folded
 * behind Connect WhatsApp, four Bird steps with three different Open buttons
 * and the key field in step 4, the cost line, the who checks it picker, and
 * key refusals that name the Bird setting.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createElement } = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const loadTs = require('./load-ts.cjs');

loadTs('src/renderer/src/i18n/index.ts');
const shared = loadTs('src/shared/whatsapp.ts');
const { WhatsAppSetupSteps, OpenFailed } = loadTs('src/renderer/src/components/WhatsAppSetupSteps.tsx');
const { saveWhatsAppKey, BirdError } = loadTs('src/main/whatsapp.ts');
const read = (rel) => fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8');
const en = JSON.parse(read('src/renderer/src/i18n/locales/en.json'));
const DASHES = /[–—]| - /;

test('the picker lists workers only; Michael only when he is alone', () => {
  // Value: protects=records follow roles and Research holds no office data; fails_when=Research, the assistant or Michael (with a team) is offered; why_new=new picker; seam=none; no_claim=the rendered select
  const god = { id: 'michael', isGod: true };
  const asst = { id: 'prep', isAssistant: true };
  const research = { id: 'research' };
  const dana = { id: 'dana' };
  const ids = (list) => shared.pickableMembers(list).map((a) => a.id);
  assert.deepEqual(ids([god, asst, research, dana]), ['dana']);
  assert.deepEqual(ids([god, asst, research]), ['michael'], 'alone, Michael is offered');
  assert.deepEqual(ids([god]), ['michael']);
  assert.deepEqual(ids([]), []);
});

test('every Bird page is an https page on bird.com', () => {
  // Value: protects=the buttons open Bird and nothing else; fails_when=an address is mistyped or not https; why_new=new constants; seam=none; no_claim=the page exists (checked signed in 2026-12-05)
  for (const k of ['BIRD_SIGNUP_URL', 'BIRD_DASHBOARD_URL', 'BIRD_NUMBERS_URL', 'BIRD_API_KEYS_URL', 'BIRD_BILLING_URL']) {
    assert.match(shared[k], /^https:\/\/bird\.com\/dashboard\//, k);
  }
  assert.equal(new Set([shared.BIRD_SIGNUP_URL, shared.BIRD_NUMBERS_URL, shared.BIRD_API_KEYS_URL, shared.BIRD_BILLING_URL]).size, 4, 'each button opens its own page');
});

test('the four steps render with three different Open buttons, the key field in step 4, and the cost line', () => {
  // Value: protects=the owner sees each step and a button per Bird page; fails_when=a step key is dropped or the labels collapse to one; why_new=new screen; seam=none; no_claim=the visual layout (mockup, manual check)
  const html = renderToStaticMarkup(createElement(WhatsAppSetupSteps, { id: 'steps', open: () => {}, keyField: createElement('input', { 'data-key': 'yes' }) }));
  assert.equal((html.match(/<li/g) || []).length, 4);
  const buttons = [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);
  assert.deepEqual(buttons, [en.whatsapp.step1Open, en.whatsapp.step2Open, en.whatsapp.step3Open]);
  assert.equal(new Set(buttons).size, 3, 'three different words');
  const fourth = html.slice(html.lastIndexOf('<li'));
  assert.match(fourth, /data-key="yes"/, 'the key field sits in step 4');
  assert.ok(html.includes(en.whatsapp.costLine));
  for (const n of [1, 2, 3, 4]) assert.ok(html.includes(en.whatsapp[`step${n}Title`]), `step ${n}`);
  const failed = renderToStaticMarkup(createElement(OpenFailed, { url: shared.BIRD_BILLING_URL }));
  assert.match(failed, /role="alert"/);
  assert.ok(failed.includes(shared.BIRD_BILLING_URL), 'the address shows to copy');
});

test('the setup words exist, say it once, and use no dashes', () => {
  // Value: protects=every new string ships and reads plainly; fails_when=a key is missing, the old paragraph returns, or a dash slips in; why_new=new copy; seam=none; no_claim=none beyond protects
  const w = en.whatsapp;
  for (const k of ['open', 'costs', 'costLine', 'openFailed', 'connectedNow', 'pickerLabel', 'pickerNone', 'giveIt', 'giving', 'pickedRestart',
    'step1Title', 'step1Line', 'step1Open', 'step2Title', 'step2Line', 'step2Open', 'step3Title', 'step3Line', 'step3Open', 'step4Title', 'step4Line']) {
    assert.equal(typeof w[k], 'string', k);
    assert.doesNotMatch(w[k], DASHES, k);
  }
  assert.equal(w.steps, undefined, 'the InfoTip paragraph is gone');
  assert.equal(w.step1Line, 'Sign up for free.', 'the cost is said once, in the cost line');
  assert.match(w.step4Line, /bk_/);
  assert.match(w.step3Line, /Platform tools, Developer tools, API keys/);
  assert.match(w.step3Line, /whatsapp scope set to Write/);
});

test('Settings: folded by default, Connect WhatsApp unfolds, Michael\'s link opens it, the picker grants like the Access card', () => {
  // Value: protects=D1-FOLD and the screen's state rules; fails_when=the steps show folded or to a connected owner, the deep link lands folded, or the picker skips the restart; why_new=new UI; seam=none; no_claim=the rendered look
  const src = read('src/renderer/src/components/WhatsAppSettings.tsx');
  assert.match(src, /const \[unfolded, setUnfolded\] = useState\(false\)/);
  assert.match(src, /\{!acct && \(\s*<PixelButton variant="secondary" size="sm" ariaExpanded=\{unfolded\} ariaControls=\{stepsId\}/);
  assert.match(src, /\{!acct && unfolded && \(\s*<WhatsAppSetupSteps id=\{stepsId\} open=\{open\} keyField=\{<>\{keyForm\}\{errorLine\}<\/>\} \/>/);
  assert.match(src, /if \(!focus \|\| acct\) return;\s*setUnfolded\(true\);/);
  assert.match(src, /const showPicker = !!acct && !needsYou && !holderId;/);
  assert.match(src, /pickableMembers\(agents\)/);
  assert.match(src, /window\.cth\.whatsappSetCapability\(agent\.id, true\)/);
  assert.match(src, /setPendingRestart\(agent\.id, \{ at: Date\.now\(\), reason: 'whatsapp' \}\)/);
  assert.match(src, /disabled=\{!pick \|\| giving\}/);
  assert.match(src, /setKey\(e\.target\.value\); setError\(null\);/, 'a refusal clears when the key changes');
  assert.match(src, /setAnnounce\(t\('whatsapp\.connectedNow'\)\)/);
  assert.match(src, /\(pickRef\.current \?\? titleRef\.current\)\?\.focus\(\)/);
  assert.doesNotMatch(src, /whatsapp\.steps'/);
  assert.match(read('src/renderer/src/components/AppConnections.tsx'), /<WhatsAppSettings focus=\{at\('whatsapp'\)\} \/>/);
  // The mailbox dialog keeps its steps through the shared card.
  const dialog = read('src/renderer/src/components/AddMailboxDialog.tsx');
  assert.match(dialog, /import \{ Step \} from '\.\/SetupStep';/);
  assert.doesNotMatch(dialog, /function Step\(/);
});

test('a refused key names the Bird setting', async () => {
  // Value: protects=the owner learns where to make the right key; fails_when=the words revert to the vague ones; why_new=new strings; seam=a fake Bird client; no_claim=Bird's menu names (live check)
  const deps = (fail) => ({
    getConfig: () => ({}), saveConfig: () => {}, setSecret: () => ({ ok: true }), deleteSecret: () => true,
    client: () => ({ listMessages: async () => { if (fail) throw new BirdError(fail, 'x', 401); return { data: [] }; } }),
    forget: () => {}, cancelSuggestions: () => {}, newId: () => 'id1'
  });
  const bad = await saveWhatsAppKey(deps(), 'sk_live_nope');
  assert.equal(bad.reason, 'That is not a Bird key. Make one in Bird under Platform tools, Developer tools, API keys; it starts with bk_.');
  const refused = await saveWhatsAppKey(deps('auth'), 'bk_us1_abcdef');
  assert.equal(refused.reason, 'Bird refused this key. Make it in the Bird workspace that has your WhatsApp number, under Platform tools, Developer tools, API keys, with the whatsapp scope set to Write.');
  assert.equal((await saveWhatsAppKey(deps(), 'bm_eu1_abcdef')).ok, true, 'bm_ keys are still accepted');
});

test('a new key reads again from setup; the first key has nothing to restart', async () => {
  // Value: protects=a key from another workspace does not reuse the old cursor; fails_when=saveWhatsAppKey keeps the cursor on a key change; why_new=specialist review P2 2026-12-06; seam=fake deps
  let cfg = {};
  let restarts = 0;
  const deps = {
    getConfig: () => cfg, saveConfig: (patch) => { cfg = { ...cfg, ...patch }; }, setSecret: () => ({ ok: true }), deleteSecret: () => true,
    client: () => ({ listMessages: async () => ({ data: [] }) }),
    forget: () => {}, cancelSuggestions: () => {}, newId: () => 'id1', restartReading: () => { restarts++; }
  };
  assert.equal((await saveWhatsAppKey(deps, 'bk_us1_abcdef')).ok, true);
  assert.equal(restarts, 0);
  cfg = { whatsapp: { ...cfg.whatsapp, businessNumber: '+15550001111' } };
  const second = await saveWhatsAppKey(deps, 'bk_eu1_ghijkl');
  assert.equal(second.ok, true);
  assert.equal(restarts, 1);
  assert.equal(second.account.id, 'id1', 'the account and its holder stay');
  assert.equal(second.account.businessNumber, undefined, 'the old number is learned again, never reused');
});
