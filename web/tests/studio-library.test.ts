import assert from 'node:assert/strict';
import test from 'node:test';
import { emailUseCases, mergeFields } from '../lib/email-template.ts';
import { isSystemEmail, studioLibraryEmails, studioUseCase } from '../lib/studio-library.ts';
import { protectedField } from '../lib/template-fields.ts';

test('the studio library holds the 27 client emails, not the system notices', async () => {
  const emails = await studioLibraryEmails();
  assert.equal(emails.length, 27);
  assert.equal(new Set(emails.map((email) => email.name)).size, 27);
  assert.equal(new Set(emails.map((email) => email.key)).size, 27);
  assert.ok(!emails.some((email) => ['access_paused', 'account_ready', 'password_reset', 'sign_in_code'].includes(email.key)));
  assert.ok(emails.some((email) => email.key === 'account_statement'), 'the client account statement stays in the library');
});

test('every imported subject is fixed and every use case is valid', async () => {
  for (const email of await studioLibraryEmails()) {
    assert.ok(email.subject.trim(), `${email.key} needs a subject`);
    assert.ok(!email.subject.includes('{{subject}}'), `${email.key} still uses {{subject}}`);
    assert.ok(Object.hasOwn(emailUseCases, email.useCase), `${email.key} has an unknown use case`);
    assert.ok(email.subject.length <= 160, `${email.key} subject is too long`);
  }
});

test('every imported body is a complete email without a protected field', async () => {
  for (const email of await studioLibraryEmails()) {
    assert.ok(email.body.length >= 20 && email.body.length <= 10000, `${email.key} body length`);
    assert.ok(email.body.includes('{{greeting}}'), `${email.key} needs a greeting`);
    assert.ok(/\{\{sign_off\}\}|\{\{sender\}\}|\{\{signature\}\}/.test(email.body), `${email.key} needs a sign-off`);
    assert.ok(!email.body.includes('info@own-id.co.uk'), `${email.key} keeps the branded footer in the body`);
    const fields = mergeFields(email.subject, email.body);
    assert.ok(fields.length <= 20, `${email.key} has too many fields`);
    assert.ok(!fields.some((field) => protectedField.test(field)), `${email.key} uses a protected field`);
  }
});

test('use cases follow the studio meaning of each master', () => {
  assert.equal(studioUseCase({ title: 'Invoice', area: 'Accounts' }), 'payment');
  assert.equal(studioUseCase({ title: 'Quotation', area: 'Accounts' }), 'quote');
  assert.equal(studioUseCase({ title: 'Project handover', area: 'Project delivery' }), 'handover');
  assert.equal(studioUseCase({ title: 'Welcome', area: 'Client care' }), 'enquiry_reply');
  assert.equal(studioUseCase({ title: 'Site survey notes', area: 'Project delivery' }), 'project_update');
  assert.equal(isSystemEmail({ group: 'Security' }), true);
  assert.equal(isSystemEmail({ group: 'Client care' }), false);
});
