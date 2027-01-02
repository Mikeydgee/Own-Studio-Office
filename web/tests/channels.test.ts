import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import {
  channelDefs, channelUploadPath, chatReplyPrompt, isChannelUploadPath, mediaTypeForUpload, messageBodyLimit, messageFile,
  messageFileLimit, parseChatReply, replyAgentsFor, slackAttachmentProblem, slackFileMediaType, slackInboundBody,
  slackMessageText, slackSignatureValid, slackToPlain, validateUploadRequests
} from '../lib/channels.ts';
import { integrationSettings, integrationValues } from '../lib/integration-settings.ts';
import { team } from '../lib/studio.ts';

const hooks = registerHooks({
  resolve(specifier, context, next) {
    return specifier === 'server-only' ? { url: 'data:text/javascript,', shortCircuit: true } : next(specifier, context);
  }
});
const { slackCreateChannel, slackPostMessage } = await import('../lib/slack.ts');
hooks.deregister();

test('each agent has one internal channel and the studio team has a shared room', () => {
  assert.equal(channelDefs.length, 8);
  assert.deepEqual(channelDefs[0], {
    slug: 'studio', name: 'Studio team', kind: 'team', agent: null, ownerOnly: false, slackChannelName: 'studio',
    detail: 'John, the studio team and every agent in one room. Mention an agent, or Michael answers.'
  });
  for (const agent of Object.keys(team) as (keyof typeof team)[]) {
    const def = channelDefs.find((item) => item.slug === agent);
    assert.ok(def, `${agent} has a channel`);
    assert.equal(def.agent, agent);
    assert.equal(def.name, team[agent].name);
    assert.equal(def.slackChannelName, agent);
    assert.equal(def.ownerOnly, agent === 'oscar');
  }
});

test('reply routing keeps each agent in its own chat and Michael as the default', () => {
  assert.deepEqual(replyAgentsFor('pam', 'Hello @meredith, please look.'), ['pam']);
  assert.deepEqual(replyAgentsFor('oscar', 'What did we spend?'), ['oscar']);
  assert.deepEqual(replyAgentsFor('studio', 'What is next for the studio?'), ['michael']);
  assert.deepEqual(replyAgentsFor('studio', '@Pam can you check the brief?'), ['pam']);
  assert.deepEqual(replyAgentsFor('studio', '@Pam @meredith @Oscar @nick @iris @angela hello'),
    ['pam', 'meredith', 'nick']);
  assert.deepEqual(replyAgentsFor('studio', 'Email pam@example.com about it'), ['michael']);
});

test('Slack request signatures verify the exact body and expire', () => {
  const secret = 'b'.repeat(32);
  const now = 1796766300000;
  const timestamp = String(now / 1000);
  const body = '{"type":"event_callback"}';
  const signature = `v0=${createHmac('sha256', secret).update(`v0:${timestamp}:${body}`).digest('hex')}`;
  assert.equal(slackSignatureValid(secret, timestamp, signature, body, now), true);
  assert.equal(slackSignatureValid(secret, timestamp, signature, `${body} `, now), false);
  assert.equal(slackSignatureValid(secret, timestamp, signature, body, now + 301_000), false);
  assert.equal(slackSignatureValid(secret, timestamp, 'v0=' + '0'.repeat(64), body, now), false);
  assert.equal(slackSignatureValid(secret, null, signature, body, now), false);
});

test('Slack markup becomes plain channel text', () => {
  assert.equal(slackToPlain('Hi <@U0D0XQ12FDH|John>, see <#C0D0XQ43XB5|own> and <https://own-id.co.uk|the site> &amp; more'),
    'Hi @John, see #own and the site (https://own-id.co.uk) & more');
  assert.equal(slackToPlain('<!here> budget &lt; 5k\u0007'), '@here budget < 5k');
});

test('long Slack text and files that cannot be saved get a clear note in the Desk', () => {
  assert.equal(slackInboundBody('Hello'), 'Hello');
  const long = slackInboundBody('a'.repeat(9000));
  assert.ok(long.length <= messageBodyLimit);
  assert.match(long, /Message cut short\. Ask in Slack for the rest\./);
  assert.equal(slackInboundBody('Hello', ['plan.zip (unsupported file type)']),
    'Hello\n\nNot saved from Slack: plan.zip (unsupported file type).');
  const both = slackInboundBody('b'.repeat(9000), ['archive.zip (unsupported file type)']);
  assert.ok(both.length <= messageBodyLimit);
  assert.match(both, /Not saved from Slack: archive\.zip/);
  assert.match(both, /Message cut short/);
  const many = slackInboundBody('Hello', Array.from({ length: 12 }, (_, index) => `f${index}.zip (unsupported file type)`));
  assert.match(many, /and 4 more/);
  assert.ok(many.length <= messageBodyLimit);
  assert.equal(slackAttachmentProblem({
    name: 'plan.png', mimetype: 'image/png', size: 10, url_private: 'https://files.slack.com/x'
  }, 0), null);
  assert.match(slackAttachmentProblem({ name: 'archive.zip', mimetype: 'application/zip' }, 0) ?? '', /archive\.zip \(unsupported file type\)/);
  assert.match(slackAttachmentProblem({
    name: 'big.mov', mimetype: 'video/quicktime', size: messageFileLimit + 1, url_private: 'https://files.slack.com/x'
  }, 0) ?? '', /larger than 25 MB/);
  assert.match(slackAttachmentProblem({ name: 'drive.pdf', mimetype: 'application/pdf', is_external: true }, 0) ?? '', /shared from another service/);
  assert.match(slackAttachmentProblem({
    name: 'six.png', mimetype: 'image/png', url_private: 'https://files.slack.com/x'
  }, 5) ?? '', /only 5 files/);
});

test('channel files accept images, documents and videos with matching content', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
  assert.equal(messageFile('plan.png', 'image/png', png)?.mediaType, 'image/png');
  assert.equal(messageFile('plan.png', 'image/jpeg', png), null);
  assert.equal(messageFile('../plan.png', 'image/png', png)?.name, '.._plan.png');
  assert.equal(messageFile('photo.gif', 'image/gif', Buffer.from('GIF89a....'))?.mediaType, 'image/gif');
  const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(8)]);
  assert.equal(messageFile('walkthrough.mp4', 'video/mp4', mp4)?.mediaType, 'video/mp4');
  assert.equal(messageFile('walkthrough.mov', 'video/quicktime', mp4)?.mediaType, 'video/quicktime');
  assert.equal(messageFile('clip.webm', 'video/webm', Buffer.from('not a webm file')), null);
  assert.equal(messageFile('clip.webm', 'video/webm', Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0]))?.mediaType, 'video/webm');
  assert.equal(messageFile('notes.txt', 'text/plain', Buffer.from('Hello studio'))?.mediaType, 'text/plain');
  assert.equal(messageFile('notes.txt', 'text/plain', Buffer.from([0x48, 0x00, 0x49])), null);
  assert.equal(messageFile('big.png', 'image/png', Buffer.concat([png, Buffer.alloc(messageFileLimit)])), null);
  assert.equal(slackFileMediaType('image/jpeg', 'jpg', 'a.jpg'), 'image/jpeg');
  assert.equal(slackFileMediaType('', 'mov', 'a.mov'), 'video/quicktime');
  assert.equal(slackFileMediaType('application/vnd.google-apps.document', 'doc', 'a'), null);
  assert.equal(mediaTypeForUpload('plan.MOV', ''), 'video/quicktime');
  assert.equal(mediaTypeForUpload('plan.bmp', 'image/bmp'), null);
  assert.equal(slackMessageText('Hello', [{ name: 'plan.png' }]), 'Hello\n\nFiles saved in Own. Studio Desk: plan.png');
});

test('a chat reply accepts an optional handoff under the handoff route rule', () => {
  const output = JSON.stringify({
    reply: 'I checked the brief and asked Michael to confirm the measurements.',
    handoff: { to: 'michael', subject: 'Confirm measurements', message: 'Ask John for the room widths.', data: { room: 'Hall' } }
  });
  const parsed = parseChatReply(output, 'pam', 'Channel follow-up');
  assert.equal(parsed?.reply, 'I checked the brief and asked Michael to confirm the measurements.');
  assert.equal(parsed?.handoff?.to, 'michael');
  assert.deepEqual(parsed?.handoff?.data, { room: 'Hall' });

  const directWithoutReason = parseChatReply(JSON.stringify({
    reply: 'Passing this on.', handoff: { to: 'meredith', subject: 'Price it', message: 'Get a quote.' }
  }), 'pam');
  assert.equal(directWithoutReason?.reply, 'Passing this on.');
  assert.equal(directWithoutReason?.handoff, null);

  const directWithReason = parseChatReply(JSON.stringify({
    reply: 'Meredith will price this.',
    handoff: { to: 'meredith', subject: 'Price it', message: 'Get a quote.', reason: 'Meredith owns the measured plan and supplier quotes.' }
  }), 'pam');
  assert.equal(directWithReason?.handoff?.to, 'meredith');

  assert.equal(parseChatReply(JSON.stringify({
    reply: 'Hello.', handoff: { to: 'oscar', subject: 'Money', message: 'Check it.' }
  }), 'pam')?.handoff, null);
  assert.equal(parseChatReply(JSON.stringify({
    reply: 'Myself.', handoff: { to: 'pam', subject: 'Myself', message: 'Check it.', reason: 'A long enough reason here.' }
  }), 'pam')?.handoff, null);
  assert.equal(parseChatReply('Plain reply from the model', 'pam')?.reply, 'Plain reply from the model');
  assert.equal(parseChatReply(JSON.stringify({ reply: '' }), 'pam'), null);
  assert.equal(parseChatReply('   ', 'pam'), null);
  assert.match(chatReplyPrompt('oscar', 'Oscar'), /Never hand off to oscar/);
  assert.match(chatReplyPrompt('pam', 'Pam'), new RegExp(`${team.pam.name}, Client & Briefs`));
});

test('direct browser uploads use channel-scoped storage paths and checked limits', () => {
  const channelA = '10000000-0000-4000-8000-000000000001';
  const channelB = '10000000-0000-4000-8000-000000000002';
  const path = channelUploadPath(channelA);
  assert.match(path, /^own\/[a-f0-9]{64}\/[a-f0-9]{64}$/);
  assert.equal(isChannelUploadPath(channelA, path), true);
  assert.equal(isChannelUploadPath(channelB, path), false);
  assert.equal(isChannelUploadPath(channelA, `${path}/extra`), false);
  assert.notEqual(channelUploadPath(channelA), path);

  const accepted = validateUploadRequests([
    { name: 'plan.png', type: 'image/png', size: 1200 },
    { name: 'walkthrough.MOV', type: '', size: messageFileLimit }
  ]);
  assert.equal(accepted.problem, null);
  assert.deepEqual(accepted.files.map((file) => file.media), ['image/png', 'video/quicktime']);
  assert.deepEqual(validateUploadRequests([{ name: 'notes.txt', type: 'text/plain', size: messageFileLimit + 1 }]).problem, 'toolarge');
  assert.deepEqual(validateUploadRequests(Array.from({ length: 6 }, () => ({ name: 'a.png', type: 'image/png', size: 10 }))).problem, 'toomany');
  assert.deepEqual(validateUploadRequests([{ name: 'archive.zip', type: 'application/zip', size: 10 }]).problem, 'badfile');
  assert.deepEqual(validateUploadRequests([{ name: '../a.png', type: 'image/png', size: 0 }]).problem, 'badfile');
  assert.equal(validateUploadRequests('not-a-list').problem, 'badfile');
});

test('Slack settings validate tokens, the signing secret and agent bot tokens', () => {
  const form = new FormData();
  form.set('STUDIO_SLACK_BOT_TOKEN', 'xoxb-1234567890-1234567890123-abcdefABCDEF');
  form.set('STUDIO_SLACK_SIGNING_SECRET', 'c'.repeat(32));
  form.set('STUDIO_SLACK_OWNER_SLACK_ID', 'U0D0XQ12FDH');
  form.set('STUDIO_SLACK_BOT_TOKEN_PAM', 'xoxb-9999999999-9999999999999-pamBOTtoken');
  const accepted = integrationValues('slack', form);
  assert.equal(accepted.problems.length, 0);
  assert.equal(accepted.values.length, 4);
  assert.deepEqual(integrationSettings.slack.map((field) => field.key).filter((key) => key.endsWith('_PAM')), ['STUDIO_SLACK_BOT_TOKEN_PAM']);
  const bad = new FormData();
  bad.set('STUDIO_SLACK_BOT_TOKEN', 'xoxp-not-a-bot');
  bad.set('STUDIO_SLACK_SIGNING_SECRET', 'short');
  bad.set('STUDIO_SLACK_OWNER_SLACK_ID', 'john');
  assert.equal(integrationValues('slack', bad).problems.length, 3);
});

test('Slack posts use the agent identity, an agent bot token, reply threads and DM targets', async (t) => {
  const keys = ['STUDIO_SLACK_BOT_TOKEN', 'STUDIO_SLACK_SIGNING_SECRET', 'STUDIO_SLACK_BOT_TOKEN_PAM'];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  Object.assign(process.env, {
    STUDIO_SLACK_BOT_TOKEN: 'xoxb-shared-shared-shared-1234', STUDIO_SLACK_SIGNING_SECRET: 'd'.repeat(32),
    STUDIO_SLACK_BOT_TOKEN_PAM: 'xoxb-pam-pam-pam-pam-token'
  });
  t.after(() => {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key];
    }
  });
  const calls: { url: string; auth: string | null; body: Record<string, unknown> }[] = [];
  t.mock.method(globalThis, 'fetch', async (input: URL | string, init: RequestInit) => {
    calls.push({ url: String(input), auth: new Headers(init.headers).get('authorization'), body: JSON.parse(String(init.body)) as Record<string, unknown> });
    return Response.json({ ok: true, ts: '1796766300.000100' });
  });

  assert.equal(await slackPostMessage({ channel: 'C0D0XQ43XB5', text: 'Hello from Michael', agent: 'michael' }), '1796766300.000100');
  assert.equal(calls[0].url, 'https://slack.com/api/chat.postMessage');
  assert.equal(calls[0].auth, 'Bearer xoxb-shared-shared-shared-1234');
  assert.equal(calls[0].body.channel, 'C0D0XQ43XB5');
  assert.equal(calls[0].body.username, `${team.michael.name} · Own. Desk`);
  assert.equal(calls[0].body.icon_emoji, ':necktie:');

  await slackPostMessage({ channel: 'C0D1T85ZMX', text: 'Pam reply', agent: 'pam', threadTs: '1796766200.000050' });
  assert.equal(calls[1].auth, 'Bearer xoxb-pam-pam-pam-pam-token');
  assert.equal(calls[1].body.username, undefined);
  assert.equal(calls[1].body.thread_ts, '1796766200.000050');

  await slackPostMessage({ channel: 'C0D17MU5V36', text: 'From John' });
  assert.equal(calls[2].auth, 'Bearer xoxb-shared-shared-shared-1234');
  assert.equal(calls[2].body.username, undefined);

  // Replies to direct messages and group DMs post to the Slack conversation ID.
  await slackPostMessage({ channel: 'D0D0XQ12FDH', text: 'DM reply', agent: 'michael', threadTs: '1796766200.000050' });
  assert.equal(calls[3].body.channel, 'D0D0XQ12FDH');
  assert.equal(calls[3].body.thread_ts, '1796766200.000050');
  await slackPostMessage({ channel: 'G0D0X1GRP01', text: 'Group DM reply', agent: 'pam' });
  assert.equal(calls[4].body.channel, 'G0D0X1GRP01');
  await slackPostMessage({ channel: 'C0D0X1GRP01', text: 'Modern group DM reply' });
  assert.equal(calls[5].body.channel, 'C0D0X1GRP01');
  await assert.rejects(slackPostMessage({ channel: 'not-a-channel', text: 'x' }), /invalid_channel/);
});

test('private Slack channels are created as private and a name clash reports the invite hint', async (t) => {
  const keys = ['STUDIO_SLACK_BOT_TOKEN', 'STUDIO_SLACK_SIGNING_SECRET'];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  Object.assign(process.env, {
    STUDIO_SLACK_BOT_TOKEN: 'xoxb-shared-shared-shared-1234', STUDIO_SLACK_SIGNING_SECRET: 'e'.repeat(32)
  });
  t.after(() => {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key];
    }
  });
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  let reply: Record<string, unknown> = { ok: true, channel: { id: 'G0D1D95LW6N' } };
  t.mock.method(globalThis, 'fetch', async (input: URL | string, init: RequestInit) => {
    calls.push({ url: String(input), body: JSON.parse(String(init.body)) as Record<string, unknown> });
    return Response.json(reply);
  });

  assert.equal(await slackCreateChannel('oscar', { private: true }), 'G0D1D95LW6N');
  assert.equal(calls[0].url, 'https://slack.com/api/conversations.create');
  assert.deepEqual(calls[0].body, { name: 'oscar', is_private: true });
  await slackCreateChannel('pam');
  assert.deepEqual(calls[1].body, { name: 'pam', is_private: false });

  reply = { ok: false, error: 'name_taken' };
  await assert.rejects(slackCreateChannel('oscar', { private: true }), (error: unknown) =>
    error instanceof Error && (error as Error & { code?: string }).code === 'name_taken');
});
