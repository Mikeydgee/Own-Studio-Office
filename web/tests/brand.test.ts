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
    assert.match(master, /<mark[^>]*>{{greeting}}<\/mark>/);
    assert.doesNotMatch(master, /href=|Alex|Willow House|000000/);
    for (const field of entry.fields) {
      const token = '{{' + field + '}}';
      assert.ok(master.includes(token), entry.key + ' HTML missing ' + field);
      assert.ok((entry.subject + plain).includes(token), entry.key + ' text missing ' + field);
    }
    const html = previewEmail(source, example);
    assert.doesNotMatch(html, /href=|{{|undefined|cid:own-logo/);
    assert.match(html, /data:image\/png;base64,/);
    if ('pdf' in entry) {
      assert.equal(documents[entry.key as keyof typeof documents].file, entry.pdf);
      assert.equal(readFileSync('brand/documents/PDF/' + entry.pdf).subarray(0, 5).toString(), '%PDF-');
    }
  }
});

test('delivery keeps approved text and PDF, escapes markup and embeds the wordmark', () => {
  const text = '<img onerror="bad">\nhttps://example.invalid/book?a=1&b=2';
  const pdf = { filename: 'quote.pdf', content: 'cGRm' };
  const mail = brandedMail('<subject>', text, [pdf]);
  assert.equal(mail.text, text);
  assert.equal(mail.attachments[0], pdf);
  assert.match(mail.html, /&lt;subject&gt;/);
  assert.match(mail.html, /&lt;img onerror=&quot;bad&quot;&gt;<br>/);
  assert.match(mail.html, /href="https:\/\/example.invalid\/book\?a=1&amp;b=2"/);
  assert.match(mail.html, /cid:own-logo/);
});
