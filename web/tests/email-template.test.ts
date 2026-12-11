import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  emailUseCases, hasInvalidMergeToken, isEmailUseCase, mergeFieldLabel, mergeFields,
  normaliseMergeTokens, renderEmail
} from '../lib/email-template.ts';

test('email templates find and fill merge fields by name', () => {
  const subject = 'Your {{project_name}} update';
  const body = 'Hello {{ client_name }}, here is the update for {{project_name}}.';
  assert.deepEqual(mergeFields(subject, body), ['client_name', 'project_name']);
  assert.equal(normaliseMergeTokens(body), 'Hello {{client_name}}, here is the update for {{project_name}}.');
  assert.equal(hasInvalidMergeToken('Hello {{first-name}}'), true);
  assert.equal(hasInvalidMergeToken('Hello {{ client_name }}'), false);
  assert.equal(renderEmail('Hello {{client_name}}', { client_name: '  Alex  ' }), 'Hello Alex');
  assert.equal(renderEmail('Hello {{client_name}}', {}), 'Hello {{client_name}}');
});

test('email template use cases and field labels are stable', () => {
  assert.equal(isEmailUseCase('quote'), true);
  assert.equal(isEmailUseCase('nope'), false);
  assert.ok(Object.hasOwn(emailUseCases, 'handover'));
  assert.equal(mergeFieldLabel('client_name'), 'Client name');
  assert.equal(mergeFieldLabel('today'), 'Today');
});
