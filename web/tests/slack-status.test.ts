import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pendingReplyCopy, slackMessageBadges } from '../lib/slack-status.ts';
import { team } from '../lib/studio.ts';

test('Slack message badges show fallback waits and failed sends', () => {
  const at = Date.parse('2027-01-01T15:00:00Z');
  assert.deepEqual(slackMessageBadges({ author_kind: 'agent', slack_sync: 'sent', slack_attempts: 1 }),
    [{ label: 'Sent to Slack', note: 'Slack accepted this reply.' }]);
  assert.equal(slackMessageBadges({ author_kind: 'agent', slack_sync: 'failed', slack_attempts: 3 })[0].bad, true);
  assert.match(slackMessageBadges({ author_kind: 'agent', slack_sync: 'queued', slack_attempts: 0 })[0].label, /Sending/);
  assert.equal(slackMessageBadges({ author_kind: 'agent', slack_sync: 'queued', slack_attempts: 1 })[0].label,
    'Backup worker will resend');
  assert.equal(slackMessageBadges({ author_kind: 'agent', slack_sync: 'sending', slack_attempts: 1 })[0].label,
    'Backup worker will resend');
  assert.equal(slackMessageBadges({ author_kind: 'slack', source: 'slack', slack_sync: 'received' },
    [{ status: 'queued', attempts: 0, created_at: '2027-01-01T14:59:50Z' }], at).length, 0);
  assert.equal(slackMessageBadges({ author_kind: 'slack', source: 'slack', slack_sync: 'received' },
    [{ status: 'queued', attempts: 0, created_at: '2027-01-01T14:58:00Z' }], at)[0].label, 'Backup worker reply queued');
  assert.equal(slackMessageBadges({ author_kind: 'slack', source: 'slack', slack_sync: 'received' },
    [{ status: 'queued', attempts: 1, created_at: '2027-01-01T14:59:50Z' }], at)[0].label, 'Backup worker reply queued');
  assert.equal(slackMessageBadges({ author_kind: 'slack', source: 'slack', slack_sync: 'received' },
    [{ status: 'failed', attempts: 3, created_at: '2027-01-01T14:59:50Z' }], at)[0].bad, true);
  assert.equal(slackMessageBadges({ author_kind: 'member', source: 'desk', slack_sync: 'queued' }, [], at).length, 0);
  assert.equal(slackMessageBadges({ author_kind: 'agent', slack_sync: 'none', slack_attempts: 0 }, [], at).length, 0);
});

test('the channel pending line names the backup worker when a reply is late', () => {
  const at = Date.parse('2027-01-01T15:00:00Z');
  const name = team.michael.name;
  assert.equal(pendingReplyCopy(['michael'], [{ status: 'queued', attempts: 0, created_at: '2027-01-01T14:59:50Z' }], at),
    `${name} is preparing a reply…`);
  assert.match(pendingReplyCopy(['michael'], [{ status: 'queued', attempts: 1, created_at: '2027-01-01T14:59:50Z' }], at),
    new RegExp(`^${name} — the backup worker will finish the reply within 12 minutes\\.$`));
  assert.equal(pendingReplyCopy(['pam', 'meredith'], [{ status: 'running', attempts: 1, created_at: '2027-01-01T14:59:50Z' }], at),
    `${team.pam.name} and ${team.meredith.name} — the backup worker will finish the reply within 12 minutes.`);
  assert.equal(pendingReplyCopy(['pam', 'meredith'], [{ status: 'queued', attempts: 0, created_at: '2027-01-01T14:57:00Z' }], at),
    `${team.pam.name} and ${team.meredith.name} — the backup worker will finish the reply within 12 minutes.`);
  assert.equal(pendingReplyCopy([], [], at), '');
});
