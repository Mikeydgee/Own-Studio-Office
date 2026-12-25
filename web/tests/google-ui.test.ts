import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const css = read('app/google-ui.css');
const layout = read('app/layout.tsx');
const shell = read('app/shell.tsx');
const mobileNav = read('app/mobile-nav.tsx');

test('the Google UI stylesheet loads after the legacy sheets, unchanged', () => {
  const studio = layout.indexOf("import './studio.css'");
  const business = layout.indexOf("import './business-loop.css'");
  const google = layout.indexOf("import './google-ui.css'");
  assert.ok(studio > -1 && business > studio && google > business, 'google-ui.css must load last in layout');
  assert.equal((css.match(/{/g) ?? []).length, (css.match(/}/g) ?? []).length, 'balanced blocks');
  assert.ok(existsSync(new URL('../public/roboto-latin.woff2', import.meta.url)), 'Roboto is self-hosted');
});

test('the viewport follows Material colour roles in light and dark', () => {
  assert.match(layout, /export const viewport: Viewport/);
  assert.match(layout, /colorScheme: 'light dark'/);
  assert.match(layout, /media: '\(prefers-color-scheme: light\)', color: '#fef7ff'/);
  assert.match(layout, /media: '\(prefers-color-scheme: dark\)', color: '#141218'/);
});

test('tokens use Roboto, Material 3 baseline roles, shape and elevation', () => {
  assert.match(css, /font-family: "Roboto"/);
  assert.match(css, /--m3-primary: #6750a4/);
  assert.match(css, /--m3-on-primary: #ffffff/);
  assert.match(css, /--m3-primary-container: #eaddff/);
  assert.match(css, /--m3-surface: #fef7ff/);
  assert.match(css, /--m3-surface-container-lowest: #ffffff/);
  assert.match(css, /--m3-shape-xl: 28px/);
  assert.match(css, /--m3-elev-3:/);
  assert.match(css, /@media \(prefers-color-scheme: dark\)/);
  assert.match(css, /--m3-primary: #d0bcff/);
  assert.match(css, /prefers-reduced-motion: reduce/);
});

test('layout follows window size classes: bottom bar, rail, then drawer', () => {
  assert.match(css, /@media \(max-width: 599px\)/);
  assert.match(css, /@media \(min-width: 600px\) and \(max-width: 1199px\)/);
  assert.match(css, /@media \(min-width: 1200px\)/);
  assert.match(css, /grid-template-columns: 80px minmax\(0, 1fr\)/);
  assert.match(css, /grid-template-columns: 256px minmax\(0, 1fr\)/);
  assert.match(css, /grid-template-columns: 256px minmax\(0, 1fr\) 360px/, 'chat is a 360dp supporting pane');
  assert.match(css, /height: calc\(80px \+ env\(safe-area-inset-bottom/, '80dp navigation bar');
  assert.match(css, /height: 32px;\n\s+border-radius: 999px;/, '64x32dp active indicator');
  assert.match(css, /border-radius: 28px 28px 0 0/, '28dp bottom sheet corners');
  assert.match(css, /html body \.office-plan, html body \.office-plan\[data-finance='false'\] \{ grid-template-columns: minmax\(0, 1fr\); \}/, 'office cards stack in one column on a phone');
  assert.match(css, /background: var\(--m3-primary-container\);\n\s+color: var\(--m3-on-primary-container\);\n\s+font-size: 0;/, '56dp FAB');
  assert.doesNotMatch(layout, /user-scalable=no|maximumScale/, 'do not disable pinch zoom');
});

test('cards, controls and chat use Material surfaces and shapes', () => {
  assert.match(css, /html body :is\(\.panel, \.metric[\s\S]*?border-radius: 12px/);
  assert.match(css, /html body \.filters a \{[\s\S]*?border-radius: 8px/);
  assert.match(css, /html body \.button \{[\s\S]*?border-radius: 999px/);
  assert.match(css, /html body \.chat-bubble \{[\s\S]*?background: var\(--m3-surface-container-high\)/);
  assert.match(css, /data-author='owner'\] \.chat-bubble \{[\s\S]*?background: var\(--m3-primary-container\)/);
  assert.match(css, /html body \.chat-suggestion \{[\s\S]*?border-radius: 8px/);
  assert.match(css, /html body \.michael-chat\[data-presentation='inline'\] \{[\s\S]*?border-radius: 16px/);
  assert.match(css, /html body \.auth-shell \{[\s\S]*?align-items: center/);
});

test('the shell exposes four destinations with icons to the navigation bar', () => {
  assert.match(shell, /\['today', 'office', 'projects', 'customers'\]/);
  assert.match(shell, /m3-shell/);
  assert.match(shell, /iconKey: item\.key/);
  assert.match(mobileNav, /const tabIcons: Record<string, LucideIcon>/);
  assert.match(mobileNav, /className="m3-nav-indicator"/);
  assert.match(mobileNav, /aria-label="Primary"/);
  assert.match(mobileNav, /role="dialog" aria-modal="true" aria-label=/);
});
