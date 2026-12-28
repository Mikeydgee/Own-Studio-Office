import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { brandedMail, previewEmail } from '../lib/brand-mail.ts';
import catalogue from '../brand/emails/catalogue.json' with { type: 'json' };
import documents from '../brand/documents/Desk/catalogue.json' with { type: 'json' };

test('the review library pairs all email examples with their matching masters', () => {
  assert.equal(Object.keys(catalogue).length, 48);
  assert.equal(Object.keys(documents).length, 27);
  for (const entry of Object.values(catalogue)) {
    const example = JSON.parse(readFileSync(`brand/emails/examples/${entry.key}.json`, 'utf8'));
    const source = readFileSync(`brand/emails/templates/${entry.key}.html`, 'utf8');
    const master = previewEmail(source);
    const plain = readFileSync(`brand/emails/templates/${entry.key}.txt`, 'utf8');
    assert.match(source, /class="dr-bg"[^>]*background-color:#ece6db/);
    assert.match(source, /class="dr-sheet"[^>]*background-color:#f8f4ec/);
    assert.match(source, /background-color:#9c5e30/);
    assert.match(source, /cid:own-light-logo/);
    assert.match(source, /cid:own-dark-logo/);
    assert.doesNotMatch(source, /cid:own-logo/);
    assert.match(source, /prefers-color-scheme: dark/);
    assert.match(source, /class="dr-logo dr-logo-light"/);
    assert.match(source, /class="dr-logo dr-logo-dark"/);
    if ('action' in entry && entry.action) {
      assert.match(source, /<td class="dr-button"[^>]*><a class="dr-button" href="{{action_url}}"[^>]*>/);
      assert.match(source, />[^<]+ &rarr;<\/a>/);
      assert.match(source, /<a class="dr-link" href="{{action_url}}"[^>]*>{{action_url}}<\/a>/);
    }
    if ('pdf' in entry) assert.match(source, /class="dr-card"/);
    if (entry.key === 'two_factor_code') assert.match(source, /class="dr-code"/);
    assert.match(master, /<mark class="dr-token"[^>]*>{{greeting}}<\/mark>/);
    assert.doesNotMatch(master, /href=|Alex|Willow House|000000|#F4F1EA|background:#fff/);
    for (const field of entry.fields) {
      const token = '{{' + field + '}}';
      assert.ok(master.includes(token), entry.key + ' HTML missing ' + field);
      assert.ok((entry.subject + plain).includes(token), entry.key + ' text missing ' + field);
    }
    const html = previewEmail(source, example);
    assert.doesNotMatch(html, /href=|{{|undefined|cid:own-logo|cid:own-light-logo|cid:own-dark-logo/);
    assert.match(html, /data:image\/png;base64,/);
    if ('action' in entry && entry.action) {
      assert.ok(html.includes(example.action_url), entry.key + ' link missing');
      assert.match(html, /class="dr-button"/);
    }
    if ('pdf' in entry) {
      assert.equal(documents[entry.key as keyof typeof documents].file, entry.pdf);
      assert.equal(readFileSync('brand/documents/PDF/' + entry.pdf).subarray(0, 5).toString(), '%PDF-');
    }
  }
});

test('delivery keeps approved text and PDF, escapes markup and embeds both lockups', () => {
  const text = '<img onerror="bad">\nhttps://example.invalid/book?a=1&b=2';
  const pdf = { filename: 'quote.pdf', content: 'cGRm' };
  const mail = brandedMail('<subject>', text, [pdf]);
  assert.equal(mail.text, text);
  assert.equal(mail.attachments[0], pdf);
  assert.match(mail.html, /&lt;subject&gt;/);
  assert.match(mail.html, /&lt;img onerror=&quot;bad&quot;&gt;<\/span><br>/);
  assert.match(mail.html, /href="https:\/\/example.invalid\/book\?a=1&amp;b=2"/);
  assert.match(mail.html, /cid:own-light-logo/);
  assert.match(mail.html, /cid:own-dark-logo/);
  assert.match(mail.html, /prefers-color-scheme: dark/);
  assert.match(mail.html, /#f8f4ec/);
  assert.match(mail.html, /#9c5e30/);
  for (const id of ['own-light-logo', 'own-dark-logo']) {
    const found = mail.attachments.find((item) => 'content_id' in item && item.content_id === id);
    assert.ok(found && found.content.length > 1000, id);
  }
});

test('a Desk action line becomes a styled button with the exact link shown', () => {
  const link = 'https://desk.example/?task=10000000-0000-4000-8000-0000000000aa#review';
  const mail = brandedMail('A Studio Desk item needs review', 'Hello John,\n\nWork is ready.\n\nOpen the task: ' + link);
  assert.match(mail.html, /Hello John,<\/span><br><br>/);
  assert.match(mail.html, /<a class="dr-button" href="https:\/\/desk\.example\/\?task=10000000-0000-4000-8000-0000000000aa#review"/);
  assert.match(mail.html, />Open the task &rarr;<\/a>/);
  assert.match(mail.html, /color:#7f4427;text-decoration:underline">https:\/\/desk\.example\/\?task=10000000-0000-4000-8000-0000000000aa#review<\/a>/);
  assert.match(mail.html, /A Studio Desk item needs review/);
});
