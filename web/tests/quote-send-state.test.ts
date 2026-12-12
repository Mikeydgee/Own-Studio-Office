import assert from 'node:assert/strict';
import { test } from 'node:test';
import { latestQuoteDocuments, quoteDocumentStatusLabels, quoteSendState } from '../lib/quote-document.ts';

const document = (status: 'draft' | 'queued' | 'sent' | 'attention') => ({ status });

test('a draft can be sent only when email is configured', () => {
  assert.equal(quoteSendState(document('draft'), true), 'ready');
  assert.equal(quoteSendState(document('draft'), false), 'email-off');
  assert.equal(quoteSendState(document('attention'), true), 'ready');
});

test('a sent or queued version is not offered again', () => {
  assert.equal(quoteSendState(document('sent'), true), 'already-sent');
  assert.equal(quoteSendState(document('queued'), true), 'already-sent');
});

test('no stored version means no send form', () => {
  assert.equal(quoteSendState(null, true), 'no-document');
  assert.equal(quoteSendState(undefined, false), 'no-document');
  assert.deepEqual(Object.keys(quoteDocumentStatusLabels).sort(), ['attention', 'draft', 'queued', 'sent']);
});

test('the newest stored version is the one offered', () => {
  const latest = latestQuoteDocuments([
    { enquiry_id: 'a', version: 1, valid_until: '2027-01-04', status: 'sent' },
    { enquiry_id: 'a', version: 3, valid_until: '2027-02-01', status: 'draft' },
    { enquiry_id: 'a', version: 2, valid_until: '2027-01-20', status: 'sent' },
    { enquiry_id: 'b', version: 1, valid_until: '2027-01-10', status: 'draft' }
  ] as never);
  assert.equal(latest.get('a')?.version, 3);
  assert.equal(latest.get('b')?.version, 1);
});
