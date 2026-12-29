import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatPounds } from '../lib/growth.ts';
import {
  amountPence, defaultValidUntil, latestQuoteDocuments, longDate, newestQuoteDocument, quoteAmountInput,
  quoteEmailBody, quoteEmailSubject, quoteFileName, quoteItemsFromForm, quoteScope, quoteTotal, type QuoteItem
} from '../lib/quote-document.ts';

const items: QuoteItem[] = [
  { description: 'Design fee', amount_pence: 2_100_000 },
  { description: 'Site visits', amount_pence: 300_000 }
];

test('quote amounts parse from pounds and reject bad input', () => {
  assert.equal(amountPence('2400'), 240_000);
  assert.equal(amountPence('2400.50'), 240_050);
  assert.equal(amountPence('0'), 0);
  assert.equal(amountPence('1.2'), 120);
  assert.equal(amountPence('1,200'), null);
  assert.equal(amountPence('-4'), null);
  assert.equal(amountPence('1000001'), null);
  assert.equal(amountPence('12.345'), null);
});

test('a quote is valid for 30 days and the total adds every line', () => {
  assert.equal(defaultValidUntil('2026-12-12'), '2027-01-11');
  assert.equal(defaultValidUntil('2026-02-01'), '2026-03-03');
  assert.equal(quoteTotal(items), 2_400_000);
  assert.equal(quoteTotal([]), 0);
});

test('item rows skip blank lines and keep valid ones', () => {
  const form = new Map([
    ['item_0_description', 'Design fee'], ['item_0_amount', '21000'],
    ['item_1_description', ''], ['item_1_amount', ''],
    ['item_2_description', 'Site visits'], ['item_2_amount', '3000']
  ]);
  assert.deepEqual(quoteItemsFromForm((name) => form.get(name) ?? ''), items);
});

test('the scope falls back to the enquiry type', () => {
  assert.equal(quoteScope('  Kitchen   and snug.  ', 'Residential'), 'Kitchen and snug.');
  assert.match(quoteScope('', 'Residential'), /Interior design services for this residential project/);
});

test('the quote email names the version, the total and the validity date', () => {
  assert.equal(quoteEmailSubject('ENQ-024', 3), 'Your quote from Own. Interior Design (v3 · ENQ-024)');
  const body = quoteEmailBody({
    clientName: 'Alex Sample', reference: 'ENQ-024', version: 3,
    totalPence: 2_400_000, validUntil: '2027-01-11'
  });
  assert.match(body, /Hello Alex,/);
  assert.match(body, /version 3/);
  assert.ok(body.includes(`Total: ${formatPounds(2_400_000)}`));
  assert.ok(body.includes(`Valid until: ${longDate('2027-01-11')}`));
  assert.match(body, /Own\. Interior Design/);
});

test('a stored amount fills the pounds input and the newest version wins regardless of order', () => {
  assert.equal(quoteAmountInput(240_000), '2400');
  assert.equal(quoteAmountInput(240_050), '2400.50');
  assert.equal(quoteAmountInput(5), '0.05');
  assert.equal(quoteAmountInput(0), '0');
  assert.equal(quoteAmountInput(null), '');
  assert.equal(quoteAmountInput(undefined), '');
  assert.equal(newestQuoteDocument([]), null);
  assert.equal(newestQuoteDocument([{ version: 1 }, { version: 3 }, { version: 2 }])?.version, 3);
});

test('the file name is safe and the latest version wins', () => {
  assert.equal(quoteFileName('ENQ 024/1', 2), 'Own-quote-ENQ-024-1-v2.pdf');
  assert.equal(quoteFileName('', 1), 'Own-quote-quote-v1.pdf');

  const latest = latestQuoteDocuments([
    { enquiry_id: 'e1', version: 1, valid_until: '2027-01-01' },
    { enquiry_id: 'e1', version: 3, valid_until: '2027-02-01' },
    { enquiry_id: 'e2', version: 2, valid_until: '2027-01-20' }
  ]);
  assert.equal(latest.get('e1')?.version, 3);
  assert.equal(latest.get('e2')?.valid_until, '2027-01-20');
});
