import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  bareAddress, baseMailboxAddress, mailboxById, mailboxConfigFromEnv, mailboxForAgent, matchMailbox,
  parseMailboxConfig, senderIdentity, serializeMailboxConfig
} from '../lib/mailboxes.ts';

const valid = {
  version: 1,
  mailboxes: [
    {
      id: 'enquiries', label: 'Own. Enquiries', address: 'enquiries@example.com',
      purpose: 'enquiry', receive_agent: 'pam', send_agents: ['pam'], enabled: true
    },
    {
      id: 'team', label: 'Own. Team', address: 'team@example.com',
      purpose: 'team', receive_agent: 'michael',
      send_agents: ['michael', 'pam', 'meredith', 'oscar', 'nick', 'iris', 'angela'], enabled: true
    }
  ]
};

test('mailbox routing accepts the documented two-inbox shape', () => {
  const mailboxes = parseMailboxConfig(JSON.stringify(valid));
  assert.ok(mailboxes);
  assert.deepEqual(mailboxes.map((mailbox) => mailbox.id), ['enquiries', 'team']);
  assert.equal(mailboxes[0].receive_agent, 'pam');
  assert.deepEqual(mailboxes[1].send_agents, ['michael', 'pam', 'meredith', 'oscar', 'nick', 'iris', 'angela']);
  assert.equal(senderIdentity(mailboxes[0]), 'Own. Enquiries <enquiries@example.com>');
  assert.equal(bareAddress('Own. Enquiries <ENQUIRIES@EXAMPLE.COM>'), 'enquiries@example.com');
  assert.equal(matchMailbox(mailboxes, ['team@example.com'])?.id, 'team');
  assert.equal(matchMailbox(mailboxes, ['Own. Team <TEAM+r-0a57088a-7688-413b-bdfa-5f18619dd3b8@example.com>'])?.id, 'team');
  assert.equal(matchMailbox(mailboxes, ['unknown+r-0a57088a-7688-413b-bdfa-5f18619dd3b8@example.com']), null);
  assert.equal(baseMailboxAddress('Own. Team <Team+r-token@EXAMPLE.COM>'), 'team@example.com');
  assert.equal(baseMailboxAddress('team@example.com'), 'team@example.com');
  assert.equal(mailboxById(mailboxes, 'enquiries')?.purpose, 'enquiry');
  assert.equal(mailboxForAgent(mailboxes, 'angela')?.id, 'team');
  assert.equal(mailboxForAgent(mailboxes, 'angela', 'enquiries')?.id, 'team');
  assert.equal(mailboxForAgent(mailboxes, 'pam', 'enquiries')?.id, 'enquiries');
  assert.equal(serializeMailboxConfig(mailboxes), JSON.stringify(valid, null, 2));
});

test('mailbox routing fails closed for bad addresses, agents and duplicates', () => {
  const copy = (change: (value: typeof valid) => void) => {
    const value = structuredClone(valid);
    change(value);
    return value;
  };
  assert.equal(parseMailboxConfig(copy((value) => { value.mailboxes[0].address = 'not-an-email'; })), null);
  assert.equal(parseMailboxConfig(copy((value) => { value.mailboxes[0].receive_agent = 'nobody'; })), null);
  assert.equal(parseMailboxConfig(copy((value) => { value.mailboxes[0].send_agents = []; })), null);
  assert.equal(parseMailboxConfig(copy((value) => { value.mailboxes[0].send_agents = ['pam', 'pam']; })), null);
  assert.equal(parseMailboxConfig(copy((value) => { value.mailboxes[1].address = 'enquiries@example.com'; })), null);
  assert.equal(parseMailboxConfig(copy((value) => { value.mailboxes[1].id = 'enquiries'; })), null);
  assert.equal(parseMailboxConfig(copy((value) => { value.mailboxes[0].label = 'Bad <name>'; })), null);
  assert.equal(parseMailboxConfig(copy((value) => { value.mailboxes[0].label = 'Bad "name"'; })), null);
  assert.equal(parseMailboxConfig(copy((value) => { value.mailboxes[0].enabled = 'yes' as unknown as boolean; })), null);
  assert.equal(parseMailboxConfig('{not json'), null);
  assert.equal(parseMailboxConfig({ version: 2, mailboxes: [] }), null);
  assert.equal(parseMailboxConfig({ version: 1, mailboxes: [] })?.length, 0);
});

test('a disabled inbox is ignored and an empty environment has no route', () => {
  const value = structuredClone(valid);
  value.mailboxes[0].enabled = false;
  const mailboxes = parseMailboxConfig(value);
  assert.ok(mailboxes);
  assert.equal(matchMailbox(mailboxes, ['enquiries@example.com']), null);
  assert.equal(mailboxForAgent(mailboxes, 'pam')?.id, 'team');
  assert.deepEqual(mailboxConfigFromEnv({} as NodeJS.ProcessEnv), []);
  assert.deepEqual(mailboxConfigFromEnv({ STUDIO_MAILBOX_CONFIG: JSON.stringify(value) } as unknown as NodeJS.ProcessEnv), mailboxes);
});
