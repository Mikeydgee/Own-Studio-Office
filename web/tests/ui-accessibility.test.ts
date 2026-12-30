import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';

const read = (relative: string) => readFile(new URL(`../app/${relative}`, import.meta.url), 'utf8');

async function productCss(dir: URL, found: string[] = []): Promise<string[]> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (entry.name !== 'redesign') await productCss(new URL(`${entry.name}/`, dir), found);
    } else if (entry.name.endsWith('.css')) {
      found.push(new URL(entry.name, dir).pathname);
    }
  }
  return found;
}

test('product CSS keeps meaningful labels at 12px or larger', async () => {
  const root = new URL('../app/', import.meta.url);
  const files = await productCss(root);
  assert.ok(files.length > 10);
  const small: string[] = [];
  for (const file of files) {
    const source = await readFile(file, 'utf8');
    for (const match of source.matchAll(/font-size:\s*(\d*\.?\d+)(px|rem)/g)) {
      const size = Number(match[1]);
      if (match[2] === 'px' && size < 12) small.push(`${file}: ${match[0]}`);
      if (match[2] === 'rem' && size < 0.75) small.push(`${file}: ${match[0]}`);
    }
    for (const match of source.matchAll(/font:\s*(?:(?:italic|normal|bold|bolder|lighter|small-caps|\d{3})\s+)*(\d*\.?\d+)(px|rem)/g)) {
      const size = Number(match[1]);
      if (match[2] === 'px' && size < 12) small.push(`${file}: ${match[0]}`);
      if (match[2] === 'rem' && size < 0.75) small.push(`${file}: ${match[0]}`);
    }
  }
  assert.deepEqual(small, []);
});

test('phone text links meet the 44px tap target and the social archive keeps every column', async () => {
  const css = await read('studio.css');
  assert.match(css, /@media\(max-width:680px\)\{[\s\S]*?\.text-link\{min-height:44px;padding-block:10px\}/);
  assert.match(css, /\.growth-table:not\(\.social-archive\) th:nth-child\(3\),\.growth-table:not\(\.social-archive\) td:nth-child\(3\)\{display:none\}/);
  assert.doesNotMatch(css, /(?:^|\n)\s*\.growth-table th:nth-child\(3\),\.growth-table td:nth-child\(3\)\{display:none\}/);
  assert.match(css, /\.social-archive-wrap\{max-width:100%;overflow-x:auto/);
  assert.match(css, /\.social-archive\{min-width:620px\}/);
  const social = await read('growth/social/page.tsx');
  assert.match(social, /<div className="social-archive-wrap" role="region" aria-label="Campaign archive table" tabIndex=\{0\}>/);
});

test('quick add, feed issue and document windows use native modal dialogs', async () => {
  for (const file of ['quick-add/view.tsx', 'studio-feed.tsx', 'handoffs/document-window.tsx']) {
    const source = await read(file);
    assert.match(source, /<dialog\b/, `${file} uses a native dialog`);
    assert.match(source, /\.showModal\(\)/, `${file} opens with showModal`);
    assert.doesNotMatch(source, /aria-modal="true"/, `${file} no longer hand-rolls aria-modal`);
    assert.doesNotMatch(source, /className="quick-add-backdrop"|className="feed-modal" role="presentation"/, `${file} no legacy backdrop`);
  }
  const quickAdd = await read('quick-add/view.tsx');
  assert.match(quickAdd, /onCancel=\{\(event\) => \{ event\.preventDefault\(\)/);
  assert.match(quickAdd, /returnFocus\.current/);
  const feed = await read('studio-feed.tsx');
  assert.match(feed, /issueTextarea\.current\?\.focus\(\)/);
  assert.match(feed, /issueReturnFocus\.current/);
  const documentWindow = await read('handoffs/document-window.tsx');
  assert.match(documentWindow, /headingRef\.current\?\.focus/);
});

test('MFA setup moves focus to the code field and announces setup readiness', async () => {
  const form = await read('mfa/form.tsx');
  assert.match(form, /const codeRef = useRef<HTMLInputElement>\(null\)/);
  assert.match(form, /codeRef\.current\?\.focus\(\)/);
  assert.match(form, /<p className="sr-only" role="status" aria-live="polite">\{announcement\}<\/p>/);
  assert.match(form, /Setup key ready\. Enter the six-digit code/);
});

test('passkey remove toggle exposes its expanded state and controls the confirm form', async () => {
  const passkeys = await read('security/passkeys.tsx');
  assert.match(passkeys, /aria-expanded=\{confirming === passkey\.id\} aria-controls=\{`passkey-confirm-\$\{passkey\.id\}`\}/);
  assert.match(passkeys, /id=\{`passkey-confirm-\$\{passkey\.id\}`\}/);
  assert.doesNotMatch(passkeys, /aria-expanded=\{false\}/);
});

test('integration dialogs focus their heading on open', async () => {
  const modal = await read('integrations/modal.tsx');
  assert.match(modal, /<h2 id=\{headingId\} ref=\{headingRef\} tabIndex=\{-1\}>/);
  assert.match(modal, /headingRef\.current\?\.focus\(\{ preventScroll: true \}\)/);
});

test('knowledge author names come from the member directory, never the Auth admin user list', async () => {
  const page = await read('knowledge/page.tsx');
  assert.doesNotMatch(page, /listUsers/);
  assert.doesNotMatch(page, /systemClient\(\)/);
  assert.match(page, /db\.rpc\('studio_account_directory'\)/);
  assert.match(page, /if \(error\) return \{\};/);
});
