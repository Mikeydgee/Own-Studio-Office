'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (p) => fs.readFileSync(path.resolve(__dirname, '..', p), 'utf8');

test('the app header and setup use the approved Own. wordmark', () => {
  for (const screen of ['shell/TopBar', 'components/OnboardingWizard', 'components/OfficeFolderMissing']) {
    assert.match(read(`src/renderer/src/${screen}.tsx`), /<OwnLockup \/>/, screen);
  }
  assert.match(read('src/renderer/src/components/OwnLockup.tsx'), /@brandkit\/own\/wordmark\.png\?url/);
  assert.match(read('src/renderer/src/design/own-brand.css'), /\.own-lockup img \{[^}]*background: var\(--own-ink-deep\)/);
  assert.match(read('electron.vite.config.ts'), /'@brandkit': resolve\(__dirname, 'branding'\)/);
});

test('the splash, window icon and installers use Own. brand assets', () => {
  const main = read('src/renderer/src/main.tsx');
  assert.match(main, /import brandMark from '@brandkit\/own\/icon\.png\?url';/);
  assert.match(main, /favicon\.href = brandMark;/);
  assert.match(main, /img\.src = wordmark;/);
  const builder = read('electron-builder.yml');
  for (const file of ['icon.png', 'icon.ico', 'icon.icns']) {
    assert.ok(fs.existsSync(path.resolve(__dirname, '../branding/own', file)), file);
    assert.ok(builder.includes(`icon: branding/own/${file}`), file);
  }
});
