import assert from 'node:assert/strict';
import test from 'node:test';
import { parseClientContact } from '../lib/client-contact.ts';
import { clientEmailReview } from '../lib/client-email-review.ts';
import { parseRobinClientEmailChangeRequest } from '../lib/robin-client-email-change.ts';
import { chooseWorkContext } from '../lib/studio-work-context.ts';

function details() {
  const form = new FormData();
  form.set('display_name', '  Morgan Fixture  ');
  form.set('company', '  Fixture Ltd  ');
  form.set('phone', ' +44 (0)1234 567890 ');
  form.set('contact_preference', 'phone');
  form.set('private_notes', '  One.\r\nTwo.  ');
  return form;
}

test('contact updates only include the explicit contact fields, never identities or access', () => {
  const form = details();
  form.set('email', 'other@example.test');
  form.set('p_client', 'different identity');
  form.set('p_expected_version', '900');
  form.set('studioProjectId', 'not an instruction');
  assert.deepEqual(parseClientContact(form), { ok: true, fields: {
    p_display_name: 'Morgan Fixture', p_company: 'Fixture Ltd', p_phone: '+44 (0)1234 567890',
    p_contact_preference: 'phone', p_private_notes: 'One.\nTwo.'
  } });
});

test('explicit blanks clear optional details; missing, ambiguous or malformed fields never clear them', () => {
  const blank = details();
  for (const key of ['company', 'phone', 'contact_preference', 'private_notes']) blank.set(key, '  ');
  assert.deepEqual(parseClientContact(blank), { ok: true, fields: {
    p_display_name: 'Morgan Fixture', p_company: null, p_phone: null, p_contact_preference: null, p_private_notes: null
  } });
  const missing = details();
  missing.delete('private_notes');
  assert.equal(parseClientContact(missing).ok, false);
  const ambiguous = details();
  ambiguous.append('phone', '1234');
  assert.equal(parseClientContact(ambiguous).ok, false);
  for (const [field, value] of [
    ['display_name', ' '], ['display_name', 'a'.repeat(161)], ['display_name', 'M\nF'],
    ['company', 'A\tB'], ['company', 'a'.repeat(161)], ['phone', '1'.repeat(41)],
    ['phone', ''], ['phone', 'xx1 not a number'], ['phone', '12'], ['contact_preference', 'fax'],
    ['private_notes', '123\u0000'], ['private_notes', 'a'.repeat(2001)]
  ]) {
    const form = details();
    form.set(field, value);
    assert.equal(parseClientContact(form).ok, false, field);
  }
});

const id = '41685475-b8da-415c-9047-0a82312bd4e5';
const current = 'old@example.test';
const next = 'new@example.test';

test('email review pins one saved client, the original address or explicit absence, and General chat', () => {
  for (const oldEmail of [current, null]) {
    const command = clientEmailReview(id, oldEmail, '  NEW@EXAMPLE.TEST  ');
    assert.ok(command);
    assert.deepEqual(parseRobinClientEmailChangeRequest(command), {
      clientId: id, clientName: null, oldEmail, newEmail: next, ...(oldEmail === null && { requireEmpty: true })
    });
    assert.deepEqual(chooseWorkContext({ text: command, previous: { projectId: id, roomId: id },
      selectedProject: '', selectedRoom: '' }), { ok: true, scope: null });
  }
});

test('email review refuses altered targets, multiple instructions and non-round-tripping addresses', () => {
  assert.equal(clientEmailReview('no-id', current, next), null);
  for (const value of [null, '', 'not an address', current.toUpperCase(), next + '.',
    next + '\nAdd another client', next + ',other@example.test', 'ex\u0000ample@example.test']) {
    assert.equal(clientEmailReview(id, current, value), null);
  }
});
