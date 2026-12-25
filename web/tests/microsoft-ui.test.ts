import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const css = read('app/microsoft-ui.css');
const layout = read('app/layout.tsx');
const shell = read('app/shell.tsx');
const mobileNav = read('app/mobile-nav.tsx');

test('the Microsoft UI stylesheet loads after the legacy sheets, unchanged', () => {
  const studio = layout.indexOf("import './studio.css'");
  const business = layout.indexOf("import './business-loop.css'");
  const microsoft = layout.indexOf("import './microsoft-ui.css'");
  assert.ok(studio > -1 && business > studio && microsoft > business, 'microsoft-ui.css must load last in layout');
  assert.equal((css.match(/{/g) ?? []).length, (css.match(/}/g) ?? []).length, 'balanced blocks');
  for (const weight of ['400', '600', '700']) {
    assert.ok(existsSync(new URL(`../public/selawik-latin-${weight}.woff2`, import.meta.url)), 'Selawik is self-hosted');
  }
});

test('the viewport follows the Own paper and night canvas in light and dark', () => {
  assert.match(layout, /export const viewport: Viewport/);
  assert.match(layout, /colorScheme: 'light dark'/);
  assert.match(layout, /media: '\(prefers-color-scheme: light\)', color: '#f4f1ea'/);
  assert.match(layout, /media: '\(prefers-color-scheme: dark\)', color: '#1c1a16'/);
});

test('tokens use Segoe UI, the Own palette, radius and elevation', () => {
  assert.match(css, /"Segoe UI", "Segoe UI Variable Text", "Segoe UI Variable", Selawik/);
  assert.match(css, /font-family: "Selawik"/);
  assert.match(css, /--fl-brand: #8d4f2c/);
  assert.match(css, /--fl-brand-hover: #7a4224/);
  assert.match(css, /--fl-brand-pressed: #63351d/);
  assert.match(css, /--fl-brand-bg2: #f1e5dd/);
  assert.match(css, /--fl-bg1: #faf8f3/);
  assert.match(css, /--fl-bg3: #f4f1ea/);
  assert.match(css, /--fl-fg1: #27241f/);
  assert.match(css, /--fl-stroke1: #cfc6b8/);
  assert.match(css, /--state-done-bg: #e5eadf/);
  assert.match(css, /--state-action-bg: #f1e5dd/);
  assert.match(css, /--state-alert-bg: #f1d6c3/);
  assert.match(css, /--fl-shadow64:/);
  assert.match(css, /border-radius: 4px/);
  assert.match(css, /@media \(prefers-color-scheme: dark\)/);
  assert.match(css, /--fl-bg3: #1c1a16/);
  assert.match(css, /--fl-brand: #c08a5e/);
  assert.doesNotMatch(css, /#0f6cbd|#115ea3|#479ef5|#ebf3fc|#141414/, 'Fluent blues and greys are replaced with Own colours');
  assert.match(css, /prefers-reduced-motion: reduce/);
});

test('layout follows Fluent size ranges: header, left nav, supporting pane', () => {
  assert.match(css, /@media \(max-width: 639px\)/);
  assert.match(css, /@media \(min-width: 1024px\)/);
  assert.match(css, /@media \(min-width: 1366px\)/);
  assert.match(css, /grid-template-columns: 260px minmax\(0, 1fr\) 340px/, 'chat is a 340px supporting pane');
  assert.match(css, /grid-template-columns: 260px minmax\(0, 1fr\)/);
  assert.match(css, /width: min\(360px, 92vw\)/, 'right-hand menu panel');
  assert.match(css, /box-shadow: var\(--fl-shadow64\)/, 'quick add dialog elevation');
  assert.match(css, /html body \.quick-add-panel \{\s*\n\s*inset: 0;\s*\n\s*margin: auto;\s*\n\s*z-index: 80;/, 'quick add dialog is centred in the viewport');
  assert.match(css, /html body \.office-plan, html body \.office-plan\[data-finance='false'\] \{ grid-template-columns: minmax\(0, 1fr\); \}/, 'office cards stack in one column on a phone');
  assert.match(css, /outline: 2px solid var\(--fl-focus2\)/, 'two-tone Fluent focus stroke');
  assert.match(mobileNav, /max-width: 1023px/, 'menu panel closes when the left nav appears');
  assert.doesNotMatch(layout, /user-scalable=no|maximumScale/, 'do not disable pinch zoom');
});

test('cards, pivot filters, controls and chat use Fluent patterns', () => {
  assert.match(css, /html body :is\(\.panel, \.metric[\s\S]*?border-radius: 4px/);
  assert.match(css, /html body \.filters a\[aria-current='page'\] \{[^}]*box-shadow: inset 0 -2px 0 var\(--fl-brand\)/);
  assert.match(css, /html body \.button \{[\s\S]*?border-radius: 4px/);
  assert.match(css, /html body \.chat-bubble \{[\s\S]*?background: var\(--fl-bg1\)/);
  assert.match(css, /data-author='owner'\] \.chat-bubble \{[\s\S]*?background: var\(--fl-brand\)/);
  assert.match(css, /html body \.chat-suggestion \{[\s\S]*?border-radius: 4px/);
  assert.match(css, /html body \.michael-chat\[data-presentation='inline'\] \{[\s\S]*?border-radius: 8px/);
  assert.match(css, /html body \.auth-shell \{[\s\S]*?grid-template-columns: minmax\(0, \.9fr\) minmax\(0, 1\.1fr\)/);
});

test('the shell adds the Fluent hook and four top-level destinations', () => {
  assert.match(shell, /\['today', 'office', 'projects', 'customers'\]/);
  assert.match(shell, /fluent-shell/);
  assert.match(mobileNav, /aria-label="Primary"/);
  assert.match(mobileNav, /role="dialog" aria-modal="true" aria-label=/);
});
