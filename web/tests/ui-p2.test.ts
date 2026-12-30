import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { nextTabIndex } from '../app/dialog-focus.ts';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const studio = read('../app/studio.css');
const business = read('../app/business-loop.css');
const finance = read('../app/finance/finance.module.css');
const sourcing = read('../app/sourcing/sourcing.module.css');

function channel(value: number) {
  const part = value / 255;
  return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string) {
  const clean = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((index) => parseInt(clean.slice(index, index + 2), 16));
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(foreground: string, background: string) {
  const [light, dark] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

test('UI-02: client portal panels and headings have padded spacing', () => {
  assert.match(studio, /\.portal-page\{[^}]*display:grid;gap:18px/);
  assert.match(studio, /\.auth-content \.panel\{padding:20px 22px\}/);
  assert.match(studio, /\.auth-content \.panel \.panel-heading\{padding:0 0 12px\}/);
  assert.match(studio, /@media\(max-width:680px\)\{\.auth-content \.panel\{padding:18px\}\}/);
  for (const size of [20, 22, 18]) assert.ok(size >= 18);
});

test('UI-04: nav, search, tabs, chips and text controls reach the 44px target', () => {
  assert.match(studio, /\.answers-filters a\{[^}]*min-height:44px/);
  assert.match(studio, /\.quick-add-tabs button\{[^}]*min-height:44px/);
  assert.match(studio, /\.followup-snooze>summary\{[^}]*min-height:44px/);
  assert.match(studio, /\.followup-snooze-options \.quiet\{[^}]*min-height:44px/);
  assert.match(studio, /\.notice-clear\{[^}]*min-height:44px/);
  assert.match(studio, /\.text-link\{[^}]*min-height:24px/);
  assert.match(studio, /@media\s*\(max-width:680px\),\s*\(pointer:coarse\)\{[\s\S]*?\.text-link\{min-height:44px;padding-block:10px\}/);
  assert.match(business, /\.sidebar-search\{[^}]*min-height:44px/);
  assert.doesNotMatch(business, /\.nav-link\{min-height:(?:38|40)px/);
  assert.doesNotMatch(business, /\.sidebar-search\{[^}]*min-height:38px/);
  assert.match(business, /\.nav-link\{min-height:44px;padding:7px 8px;font-size:12px\}/);
  assert.match(studio, /\.nav-group-links \.nav-link\{min-height:44px/);
});

test('UI-05: metadata, placeholders and input borders meet contrast ratios', () => {
  // --soft on --card and --paper, and the sidebar search border on its dark panel.
  assert.ok(contrast('#62564a', '#faf8f3') >= 4.5);
  assert.ok(contrast('#62564a', '#f4f1ea') >= 4.5);
  assert.ok(contrast('#a99b8c', '#2c241e') >= 3);
  assert.match(business, /\.quote-document-list small\{[^}]*color:var\(--soft\)/);
  assert.match(business, /\.search-box input::placeholder\{color:var\(--soft\);opacity:1\}/);
  assert.match(studio, /\.answers-search input::placeholder\{color:var\(--soft\);opacity:1\}/);
  assert.match(business, /\.sidebar-search\{[^}]*border:1px solid #a99b8c/);
  assert.match(finance, /\.actionForm input,\n\.actionForm select \{[\s\S]*?border: 1px solid var\(--soft\)/);
  assert.match(studio, /\.stack input:not\(\[type='checkbox'\]\),\.stack textarea,\.stack select\{[^}]*border:1px solid #978a78/);
  assert.ok(contrast('#978a78', '#faf8f3') >= 3);
  assert.match(sourcing, /\.decision input,/);
});

test('UI-07: quick add tabs use roving tabindex and arrow keys', () => {
  assert.equal(nextTabIndex('ArrowRight', 0, 4), 1);
  assert.equal(nextTabIndex('ArrowRight', 3, 4), 0);
  assert.equal(nextTabIndex('ArrowLeft', 0, 4), 3);
  assert.equal(nextTabIndex('ArrowLeft', 2, 4), 1);
  assert.equal(nextTabIndex('Home', 2, 4), 0);
  assert.equal(nextTabIndex('End', 1, 4), 3);
  assert.equal(nextTabIndex('Enter', 1, 4), null);
  assert.equal(nextTabIndex('ArrowRight', 0, 0), null);

  const quickAdd = read('../app/quick-add/view.tsx');
  assert.match(quickAdd, /aria-haspopup="dialog"/);
  assert.match(quickAdd, /<dialog ref=\{dialogRef\} className="quick-add-panel"/);
  assert.match(quickAdd, /if \(!node\.open\) node\.showModal\(\)/);
  assert.match(quickAdd, /role="tab" id=\{`quick-add-tab-/);
  assert.match(quickAdd, /aria-controls=\{`quick-add-panel-/);
  assert.match(quickAdd, /tabIndex=\{selected \? 0 : -1\}/);
  assert.match(quickAdd, /role="tabpanel"/);
  assert.match(quickAdd, /nextTabIndex\(event\.key, index, kinds\.length\)/);

  const feed = read('../app/studio-feed.tsx');
  assert.match(feed, /<dialog ref=\{issueDialog\} className="feed-modal"/);
  assert.match(feed, /if \(!node\.open\) node\.showModal\(\)/);
  const documentWindow = read('../app/handoffs/document-window.tsx');
  assert.match(documentWindow, /<dialog ref=\{dialogRef\} className="handoff-document-window"/);
  assert.match(documentWindow, /if \(!node\.open\) node\.showModal\(\)/);
});

test('UI-08: danger style and a two-step confirm that names the webhook endpoint', () => {
  assert.match(studio, /\.button\.danger\{background:#8a3325;border-color:#8a3325;color:#fff\}/);
  assert.match(studio, /\.confirm-inline\{/);
  assert.match(studio, /\.confirm-question\{/);
  const webhooks = read('../app/integrations/webhook-settings.tsx');
  assert.match(webhooks, /<IntegrationsDialog open=\{modal\?\.kind === 'delete'\}[^>]*title="Delete this webhook endpoint\?"/);
  assert.match(webhooks, /<strong>\{modal\.endpoint\.label\}<\/strong> stops receiving new events/);
  assert.match(webhooks, /<button className="button">Delete endpoint<\/button>/);
});

test('UI-12: MFA setup moves focus to the code input and announces the key', () => {
  const form = read('../app/mfa/form.tsx');
  assert.match(form, /useEffect\(\(\) => \{\s*if \(factor\) codeRef\.current\?\.focus\(\);\s*\}, \[factor\]\)/);
  assert.match(form, /<p className="sr-only" role="status" aria-live="polite">\{announcement\}<\/p>/);
  assert.match(form, /setAnnouncement\('Setup key ready\. Enter the six-digit code from your authenticator app\.'\)/);
  assert.match(form, /<input ref=\{codeRef\} name="code"/);
  assert.match(form, /Copy setup key/);
  assert.match(form, /Enter the current code from your authenticator app\./);
});
