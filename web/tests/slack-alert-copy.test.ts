import assert from 'node:assert/strict';
import { test } from 'node:test';
import { slackFailureAlertCopy } from '../lib/slack-alert-copy.ts';
import { team } from '../lib/studio.ts';

test('owner Slack failure alerts are short and exclude message bodies', () => {
  assert.equal(slackFailureAlertCopy([], 'https://desk.example.com'), null);
  const [subject, text] = slackFailureAlertCopy([
    { kind: 'turn', agent: 'michael', channel: 'michael', reason: 'Model provider timeout\nsecret-ish' },
    { kind: 'send', agent: 'pam', authorKind: 'agent', channel: 'pam', reason: 'Slack request failed: channel_not_found' },
    { kind: 'send', authorKind: 'member', channel: 'nick', reason: 'Slack request failed: not_in_channel' }
  ], 'https://desk.example.com')!;
  assert.match(subject, /^Own\. Studio Desk: 3 failed replies or Slack sends$/);
  assert.match(text, new RegExp(`${team.michael.name} could not prepare a reply in #michael\\.`));
  assert.match(text, /Last error: Model provider timeout secret-ish\./);
  assert.match(text, new RegExp(`${team.pam.name}’s reply in #pam could not be sent to Slack\\.`));
  assert.match(text, /A Desk message in #nick could not be sent to Slack\./);
  assert.match(text, /Open Channels: https:\/\/desk\.example\.com\/channels/);
  assert.doesNotMatch(text, /hallway|Feel free to call me/);

  const long = slackFailureAlertCopy(Array.from({ length: 15 }, () => (
    { kind: 'turn' as const, agent: 'michael', channel: 'michael' }
  )), null)!;
  assert.match(long[0], /^Own\. Studio Desk: 15 failed replies or Slack sends$/);
  assert.match(long[1], /- And 3 more\./);
  assert.doesNotMatch(long[1], /Open Channels:/);
  assert.match(slackFailureAlertCopy([{ kind: 'turn', agent: 'michael', channel: 'michael' }], null)![0],
    /1 failed reply or Slack send$/);
});
