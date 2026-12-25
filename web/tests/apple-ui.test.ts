import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const css = read('app/apple-ui.css');
const layout = read('app/layout.tsx');
const shell = read('app/shell.tsx');
const mobileNav = read('app/mobile-nav.tsx');

test('the Apple UI stylesheet loads after the legacy sheets, unchanged', () => {
  const studio = layout.indexOf("import './studio.css'");
  const business = layout.indexOf("import './business-loop.css'");
  const apple = layout.indexOf("import './apple-ui.css'");
  assert.ok(studio > -1 && business > studio && apple > business, 'apple-ui.css must load last in layout');
  assert.equal((css.match(/{/g) ?? []).length, (css.match(/}/g) ?? []).length, 'balanced blocks');
});

test('the viewport covers the screen and follows the system appearance', () => {
  assert.match(layout, /export const viewport: Viewport/);
  assert.match(layout, /viewportFit: 'cover'/);
  assert.match(layout, /colorScheme: 'light dark'/);
  assert.match(layout, /media: '\(prefers-color-scheme: light\)'/);
  assert.match(layout, /media: '\(prefers-color-scheme: dark\)'/);
  assert.match(layout, /appleWebApp: \{[^}]*capable: true/);
});

test('tokens use SF type, iOS semantic colours, and a dark appearance', () => {
  assert.match(css, /-apple-system, BlinkMacSystemFont, "SF Pro Text"/);
  assert.match(css, /--ios-blue: #007aff/);
  assert.match(css, /--ios-blue-text: #0059ba/);
  assert.match(css, /--ios-blue-fill: #0066cc/);
  assert.match(css, /--paper: #f2f2f7/);
  assert.match(css, /@media \(prefers-color-scheme: dark\)/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.ok((css.match(/env\(safe-area-inset-/g) ?? []).length >= 4, 'safe-area insets are used');
});

test('layout adapts with size classes: regular sidebar, compact tab bar and sheets', () => {
  assert.match(css, /@media \(min-width: 681px\)[\s\S]*?html body \.sidebar \{/);
  assert.match(css, /grid-template-columns: 264px minmax\(0, 1fr\)/);
  assert.match(css, /max-width: 1120px/, 'a readable content width on regular width');
  assert.match(css, /@media \(max-width: 680px\)/);
  assert.match(css, /html body \.mobile-quick[\s\S]*?position: fixed;[\s\S]*?bottom: calc\(10px \+ env\(safe-area-inset-bottom/);
  assert.match(css, /border-radius: 999px/, 'floating pill tab bar');
  assert.match(css, /html body \.mobile-sheet \{[\s\S]*?inset: auto 0 0 0;[\s\S]*?border-radius: 16px 16px 0 0/);
  assert.match(css, /html body \.quick-add-panel \{[\s\S]*?inset: auto 0 0 0;/);
  assert.match(css, /min-height: 44px/, '44pt tap targets');
  assert.doesNotMatch(layout, /user-scalable=no|maximumScale/, 'do not disable pinch zoom');
});

test('surfaces, controls and chat follow the Messages and grouped-list patterns', () => {
  assert.match(css, /html body :is\(\.panel, \.metric[\s\S]*?border-radius: 16px/);
  assert.match(css, /html body \.filters \{[\s\S]*?background: var\(--ios-fill\)/);
  assert.match(css, /html body \.button \{[\s\S]*?background: var\(--ios-blue-fill\)/);
  assert.match(css, /html body \.chat-bubble \{[\s\S]*?background: var\(--ios-bubble\)/);
  assert.match(css, /html body \.michael-chat \.chat-message\[data-author='owner'\] \.chat-bubble \{[\s\S]*?background: var\(--ios-blue-fill\)/);
  assert.match(css, /html body \.chat-suggestion \{[\s\S]*?background: var\(--ios-blue-soft\)[\s\S]*?border-radius: 999px/);
  assert.match(css, /html body \.michael-chat\[data-presentation='inline'\] \{[\s\S]*?border-radius: 20px/);
  assert.match(css, /html body \.auth-shell \{[\s\S]*?align-items: center/);
});

test('the shell exposes four tab icons and stable keys to the compact tab bar', () => {
  assert.match(shell, /\['today', 'office', 'projects', 'customers'\]/);
  assert.match(shell, /apple-shell/);
  assert.match(shell, /iconKey: item\.key/);
  assert.match(mobileNav, /const tabIcons: Record<string, LucideIcon>/);
  assert.match(mobileNav, /aria-label="Primary"/);
  assert.match(mobileNav, /role="dialog" aria-modal="true" aria-label=/);
  assert.match(mobileNav, /<Icon aria-hidden size=\{22\} strokeWidth=\{1\.8\} \/>/);
});
