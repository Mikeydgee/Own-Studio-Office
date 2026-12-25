import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (path: string) => readFile(new URL(`../app/${path}`, import.meta.url), 'utf8');

test('the IBM UI stylesheet loads after the legacy sheets, unchanged', async () => {
  const layout = await read('layout.tsx');
  const studio = layout.indexOf("import './studio.css'");
  const business = layout.indexOf("import './business-loop.css'");
  const ibm = layout.indexOf("import './ibm-ui.css'");
  assert.ok(studio > -1 && business > studio && ibm > business, 'ibm-ui.css is imported last');
  assert.match(await readFile(new URL('../public/OFL-IBM-Plex.txt', import.meta.url), 'utf8'), /SIL OPEN FONT LICENSE/i);
});

test('the viewport follows the Own paper and night canvas', async () => {
  const layout = await read('layout.tsx');
  assert.match(layout, /export const viewport: Viewport/);
  assert.match(layout, /media: '\(prefers-color-scheme: light\)', color: '#f4f1ea'/);
  assert.match(layout, /media: '\(prefers-color-scheme: dark\)', color: '#1c1a16'/);
});

test('tokens use IBM Plex Sans, Own colours, square corners and the 2x grid', async () => {
  const css = await read('ibm-ui.css');
  assert.match(css, /font-family: "IBM Plex Sans"/);
  assert.match(css, /url\("\/ibm-plex-sans-latin\.woff2"\)/);
  assert.match(css, /--cds-button-primary: #8d4f2c/);
  assert.match(css, /--cds-bg: #f4f1ea/);
  assert.match(css, /--cds-bg: #1c1a16/);
  assert.match(css, /--cds-layer: #faf8f3/);
  assert.match(css, /--cds-layer: #26211c/);
  assert.match(css, /--cds-tag-green-bg: #e5eadf/);
  assert.match(css, /--cds-shell-bg: #1c1a16/);
  assert.match(css, /border-radius: 0;\s*\n\s*box-shadow: none;/, 'square tiles');
  assert.match(css, /font: 400 2rem\/2\.5rem var\(--sans\)/, '32/40 regular heading');
  assert.match(css, /--serif: "IBM Plex Sans"/);
  assert.doesNotMatch(css, /#0f62fe|#78a9ff|#161616|#f4f4f4|#262626|#001d6c/, 'Carbon blues and greys are replaced with Own colours');
});

test('layout follows Carbon breakpoints: 256px panel, 1312px grid and 352px chat', async () => {
  const css = await read('ibm-ui.css');
  assert.match(css, /grid-template-columns: 256px minmax\(0, 1fr\)/);
  assert.match(css, /@media \(min-width: 1056px\)/);
  assert.match(css, /@media \(max-width: 1055px\)/);
  assert.match(css, /@media \(min-width: 1312px\)/);
  assert.match(css, /grid-template-columns: 256px minmax\(0, 1fr\) 352px/);
  assert.match(css, /@media \(min-width: 1584px\)/);
  assert.match(css, /max-width: 1312px/);
});

test('tiles, tabs, inputs and chat use Carbon patterns', async () => {
  const css = await read('ibm-ui.css');
  assert.match(css, /html body \.filters a\[aria-current='page'\] \{ background: transparent; color: var\(--cds-text\); font-weight: 600; box-shadow: inset 0 -2px 0 var\(--cds-interactive\); \}/, 'selected tab underline');
  assert.match(css, /border-bottom: 1px solid var\(--cds-border-strong\);\s*\n\s*border-radius: 0;\s*\n\s*background: var\(--cds-field\);/, 'underlined inputs');
  assert.match(css, /border-left: 3px solid var\(--cds-interactive\)/, 'selected nav bar and notices');
  assert.match(css, /background: var\(--cds-button-primary\);\s*\n\s*color: var\(--cds-on-brand\);\s*\n\s*border: 0;\s*\n\s*border-radius: 0;/, 'flat clay focus banner');
  assert.match(css, /html body \.michael-chat\[data-presentation='inline'\] \{[^}]*border-radius: 0;/, 'square inline chat');
  assert.match(css, /html body \.quick-add-trigger \{[^}]*border-radius: 0;/, 'square quick add button');
  assert.match(css, /html body \.quick-add-panel \{[^}]*inset: 0 0 0 auto;[^}]*border-radius: 0;/, 'right-hand tearsheet');
  assert.match(css, /html body \.office-plan, html body \.office-plan\[data-finance='false'\] \{ grid-template-columns: minmax\(0, 1fr\); gap: 12px; \}/, 'office cards stack in one column on a phone');
});

test('the shell adds the Carbon hook and moves every destination into the drawer', async () => {
  const shell = await read('shell.tsx');
  const nav = await read('mobile-nav.tsx');
  assert.match(shell, /shell carbon-shell/);
  assert.match(shell, /preview-notice/);
  assert.match(shell, /const phonePrimary = pick\(\[\]\)/);
  assert.match(shell, /keys: \['today', 'brief', 'approvals', 'capacity', 'office', 'team', 'bookings', 'enquiries', 'questions', 'follow-ups', 'projects'\]/);
  assert.match(nav, /\(max-width: 1055px\)/);
  assert.match(nav, /navIcons/);
});
