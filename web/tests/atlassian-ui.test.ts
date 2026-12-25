import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (path: string) => readFile(new URL(`../app/${path}`, import.meta.url), 'utf8');

test('the Atlassian UI stylesheet loads after the legacy sheets, unchanged', async () => {
  const layout = await read('layout.tsx');
  const studio = layout.indexOf("import './studio.css'");
  const business = layout.indexOf("import './business-loop.css'");
  const atlassian = layout.indexOf("import './atlassian-ui.css'");
  assert.ok(studio > -1 && business > studio && atlassian > business, 'atlassian-ui.css is imported last');
  assert.match(await readFile(new URL('../public/OFL-Inter.txt', import.meta.url), 'utf8'), /SIL OPEN FONT LICENSE/i);
});

test('the viewport follows the Own paper and night canvas', async () => {
  const layout = await read('layout.tsx');
  assert.match(layout, /export const viewport: Viewport/);
  assert.match(layout, /media: '\(prefers-color-scheme: light\)', color: '#f4f1ea'/);
  assert.match(layout, /media: '\(prefers-color-scheme: dark\)', color: '#1c1a16'/);
});

test('tokens use Atlassian Sans with bundled Inter, Own colours, surfaces and 8px corners', async () => {
  const css = await read('atlassian-ui.css');
  assert.match(css, /font-family: "Inter"/);
  assert.match(css, /url\("\/inter-latin\.woff2"\)/);
  assert.match(css, /--serif: "Atlassian Sans", Inter/);
  assert.match(css, /--at-brand: #8d4f2c/);
  assert.match(css, /--at-brand-text: #d6a984/);
  assert.match(css, /--at-surface: #faf8f3/);
  assert.match(css, /--at-surface: #26211c/);
  assert.match(css, /--at-canvas: #f4f1ea/);
  assert.match(css, /--at-canvas: #1c1a16/);
  assert.match(css, /--at-raised: #2a241f/);
  assert.match(css, /--at-border: #d1c7b9/);
  assert.match(css, /--at-success-bg: #e5eadf/);
  assert.match(css, /--at-on-brand: #1c1a16/);
  assert.match(css, /font-weight: 653/);
  assert.match(css, /border-radius: 8px;\s*\n\s*box-shadow: var\(--at-shadow-card\);/, '8px cards');
  assert.doesNotMatch(css, /#1868db|#669df1|#e9f2ff|#1c2b41|#18191a|#1f1f21|#f8f8f8/, 'Atlassian blues and greys are replaced with Own colours');
});

test('layout uses Atlassian breaks: 240px rail, 1024/1440 columns, 1296px fixed-wide grid', async () => {
  const css = await read('atlassian-ui.css');
  assert.match(css, /grid-template-columns: 240px minmax\(0, 1fr\)/);
  assert.match(css, /@media \(min-width: 1024px\)/);
  assert.match(css, /@media \(max-width: 1023px\)/);
  assert.match(css, /@media \(min-width: 1440px\)/);
  assert.match(css, /grid-template-columns: 240px minmax\(0, 1fr\) 360px/);
  assert.match(css, /max-width: 1296px/);
  assert.match(css, /@media \(max-width: 767px\)/);
  assert.match(css, /@media \(max-width: 479px\)/);
});

test('controls, tabs, inputs, borders and overlays use Atlassian patterns', async () => {
  const css = await read('atlassian-ui.css');
  assert.match(css, /--at-border: #d1c7b9/);
  assert.match(css, /border-radius: 6px;\s*\n\s*font: 500 \.875rem\/1\.25rem var\(--sans\);/, '6px buttons');
  assert.match(css, /html body \.filters a\[aria-current='page'\] \{ background: var\(--at-selected-bg\); color: var\(--at-selected-text\); font-weight: 653; box-shadow: none; \}/, 'soft clay selected tab');
  assert.match(css, /border: 2px solid transparent;\s*\n\s*border-radius: 6px;\s*\n\s*background: var\(--at-hover\);/, 'soft 6px inputs');
  assert.match(css, /text-transform: uppercase;/, 'lozenge labels');
  assert.match(css, /html body \.quick-add-panel \{\s*\n\s*inset: 0;\s*\n\s*margin: auto;[^}]*border-radius: 12px;/, 'centred 12px dialog');
  assert.match(css, /inset: 8px 8px 8px auto;[^}]*height: auto;[^}]*border-radius: 12px;/, '12px overlay menu fits the viewport');
  assert.match(css, /html body \.nav-link\[aria-current='page'\] \{ background: var\(--at-selected-bg\); color: var\(--at-selected-text\); font-weight: 653; \}/, 'selected nav background');
  assert.match(css, /html body \.office-plan, html body \.office-plan\[data-finance='false'\] \{ grid-template-columns: minmax\(0, 1fr\); gap: 12px; \}/, 'office cards stack below 768px');
});

test('the shell adds the Atlassian hook and exposes four primary destinations', async () => {
  const shell = await read('shell.tsx');
  const nav = await read('mobile-nav.tsx');
  assert.match(shell, /shell atlassian-shell/);
  assert.match(shell, /preview-notice/);
  assert.match(shell, /pick\(robinPilot \? ownerPrimary : \['today', 'office', 'projects', 'customers'\]\)/);
  assert.match(nav, /\(max-width: 1023px\)/);
  assert.match(nav, /className="mobile-quick"/);
  assert.match(nav, /navIcons/);
});
