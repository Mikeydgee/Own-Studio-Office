import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  briefReplyAddress, briefReplyPatch, chooseReplyOutbox, clientReplyRef, findBriefReply,
  recordBriefReply, replySubjectKey, replyTokenFromAddress
} from '../lib/brief-reply.ts';

const outboxId = 'ea57088a-7688-413b-bdfa-5f18619dd3b8';
const taskId = 'cce29546-609b-4d30-a7f4-ab5e8f753480';
const projectId = '6b10a971-880a-46d7-b6d7-ad5b689a68c6';
const sent = {
  id: outboxId, task_id: taskId, recipient: 'Mike <mike@example.com>', status: 'sent',
  subject: 'A few details for 30 Clumber court, the park estate'
};
const taskRow = { id: taskId, lane: 'Home', status: 'review', project_id: projectId, draft_sections: null };
const projectRow = { id: projectId, title: '30 Clumber court, the park estate', version: 2, signoff_status: null };

type FixtureResult = { data: unknown; error: { message?: string; code?: string } | null };
function fakeDb(data: {
  outbox?: Record<string, unknown>[];
  outboxByToken?: Record<string, unknown> | null;
  task?: Record<string, unknown> | null;
  project?: Record<string, unknown> | null;
  update?: FixtureResult;
}) {
  const calls: { table: string; filters: Record<string, unknown>; update?: unknown }[] = [];
  return {
    calls,
    from(table: string) {
      const record: { table: string; filters: Record<string, unknown>; update?: unknown } = { table, filters: {} };
      calls.push(record);
      const result = async (): Promise<FixtureResult> => {
        if (table === 'studio_outbox') {
          return { data: record.filters.id ? data.outboxByToken ?? null : data.outbox ?? [], error: null };
        }
        if (table === 'studio_tasks') {
          return record.update ? data.update ?? { data: { id: taskId }, error: null } : { data: data.task ?? null, error: null };
        }
        if (table === 'studio_projects') return { data: data.project ?? null, error: null };
        throw new Error(`Unexpected table ${table}`);
      };
      const query = {
        select: () => query,
        eq(column: string, value: unknown) { record.filters[column] = value; return query; },
        not: () => query,
        gte: () => query,
        order: () => query,
        limit: () => query,
        in: () => query,
        update(values: unknown) { record.update = values; return query; },
        maybeSingle: result,
        then: (resolve: (value: FixtureResult) => unknown, reject?: (reason: unknown) => unknown) => result().then(resolve, reject)
      };
      return query;
    }
  };
}

test('a reply address token names one sent email and is read back', () => {
  assert.equal(briefReplyAddress('Own. Team <team@ownsupport.co.uk>', outboxId.toUpperCase()),
    `team+r-${outboxId}@ownsupport.co.uk`);
  assert.equal(briefReplyAddress('team@ownsupport.co.uk', 'not-a-uuid'), null);
  assert.equal(briefReplyAddress('not-an-email', outboxId), null);
  assert.equal(briefReplyAddress(`${'a'.repeat(60)}@ownsupport.co.uk`, outboxId), null);
  assert.equal(replyTokenFromAddress(`Mike <Own. Team+r-${outboxId.toUpperCase()}@ownsupport.co.uk>`), outboxId);
  assert.equal(replyTokenFromAddress('team@ownsupport.co.uk'), null);
  assert.equal(replyTokenFromAddress('team+r-not-a-token@ownsupport.co.uk'), null);
  assert.equal(replyTokenFromAddress('team+r-extra+r-token@ownsupport.co.uk'), null);
});

test('reply and forward prefixes do not change the subject key', () => {
  assert.equal(replySubjectKey('Re: RE: Fwd: A few details for 30 Clumber court'), 'a few details for 30 clumber court');
  assert.equal(replySubjectKey('  Fw :  Hello   there  '), 'hello there');
  assert.equal(replySubjectKey('Aw: Brief'), 'brief');
  assert.equal(replySubjectKey(null), '');
});

test('the Reply-To token matches only the sent email from its own recipient', () => {
  const token = `team+r-${outboxId}@ownsupport.co.uk`;
  const matched = chooseReplyOutbox([sent], { recipients: [token], sender: 'MIKE@example.com', subject: 'Re: anything' });
  assert.equal(matched?.via, 'reply-address');
  assert.equal(matched?.row.id, outboxId);
  assert.equal(chooseReplyOutbox([sent], { recipients: [token], sender: 'other@example.com', subject: 'Re: anything' }), null);
  const unknownToken = `team+r-${'00000000-0000-4000-8000-000000000000'}@ownsupport.co.uk`;
  const bySubject = chooseReplyOutbox([sent], {
    recipients: [unknownToken], sender: 'mike@example.com', subject: 'Re: A few details for 30 Clumber court, the park estate'
  });
  assert.equal(bySubject?.via, 'subject');
  assert.equal(chooseReplyOutbox([sent], { recipients: ['team@ownsupport.co.uk'], sender: 'mike@example.com', subject: 'Re: Other' }), null);
  assert.equal(chooseReplyOutbox([{ ...sent, task_id: null }], {
    recipients: ['team@ownsupport.co.uk'], sender: 'mike@example.com', subject: 'Re: A few details for 30 Clumber court, the park estate'
  }), null);
});

test('a direct reply finds the sent brief review and reopens it for Holly Daze', async () => {
  const db = fakeDb({ outboxByToken: sent, task: taskRow, project: projectRow });
  const match = await findBriefReply(db as never, {
    recipients: ['team+r-' + outboxId + '@ownsupport.co.uk'], sender: 'Mike <mike@example.com>', subject: 'Re: anything'
  });
  assert.deepEqual(match, {
    outboxId, via: 'reply-address', taskId, projectId,
    projectTitle: '30 Clumber court, the park estate', projectVersion: 2
  });
  assert.ok(match);
  const long = `Review reply\n\n${'x'.repeat(9000)}`;
  const patch = briefReplyPatch(match, {
    detail: long, sender: 'Mike <MIKE@example.com>', parent: '<reply@example.com>',
    references: '<sent@example.com> <reply@example.com>', mailboxId: 'team'
  });
  assert.equal(patch.title, 'Review reply: 30 Clumber court, the park estate');
  assert.equal(patch.detail.length, 8000);
  assert.equal(patch.agent, 'meredith');
  assert.equal(patch.source_ref, clientReplyRef);
  assert.equal(patch.source_email, 'mike@example.com');
  assert.equal(patch.inbound_message_id, '<reply@example.com>');
  assert.equal(patch.inbound_references, '<sent@example.com> <reply@example.com>');
  assert.equal(patch.mailbox_id, 'team');
  assert.equal(patch.project_version, 2);
  assert.equal(patch.result, null);
  assert.equal(patch.draft_sections, null);
  assert.equal(patch.status, 'queued');
  assert.equal(patch.attempts, 0);
  assert.equal(patch.claim_token, null);
  assert.equal(patch.closed_at, null);

  const saved = fakeDb({ update: { data: { id: taskId }, error: null } });
  assert.equal(await recordBriefReply(saved as never, match, patch), true);
  const update = saved.calls.find((call) => call.table === 'studio_tasks');
  assert.equal(update?.filters.id, taskId);
  assert.deepEqual(update?.update, patch);
  const titleOnly = briefReplyPatch({ ...match, projectTitle: 'T'.repeat(200) }, {
    detail: 'x', sender: 'mike@example.com', parent: null, references: null, mailboxId: null
  });
  assert.equal(titleOnly.title.length, 160);
  assert.equal('mailbox_id' in titleOnly, false);
});

test('a reply from another address does not use the token even with the same subject', async () => {
  const db = fakeDb({ outboxByToken: sent, outbox: [sent], task: taskRow, project: projectRow });
  const match = await findBriefReply(db as never, {
    recipients: ['team+r-' + outboxId + '@ownsupport.co.uk'], sender: 'other@example.com',
    subject: 'Re: A few details for 30 Clumber court, the park estate'
  });
  assert.equal(match, null);
  assert.equal(db.calls.some((call) => call.table === 'studio_tasks'), false);
});

test('without a token, the subject and sender find the recent sent review', async () => {
  const db = fakeDb({ outbox: [{ ...sent, status: 'queued' }, sent], task: { ...taskRow, status: 'done' }, project: projectRow });
  const match = await findBriefReply(db as never, {
    recipients: ['team@ownsupport.co.uk'], sender: 'mike@example.com',
    subject: 'Re: Fwd: A few details for 30 Clumber court, the park estate'
  });
  assert.equal(match?.via, 'subject');
  assert.equal(match?.taskId, taskId);
  assert.equal(match?.projectVersion, 2);
  const listQuery = db.calls.find((call) => call.table === 'studio_outbox');
  assert.equal(listQuery?.filters.recipient, 'mike@example.com');
  assert.equal(listQuery?.filters.status, 'sent');
});

test('a reply does not reopen a review that is busy, carries a draft or is signed off', async () => {
  const input = { recipients: ['team@ownsupport.co.uk'], sender: 'mike@example.com',
    subject: 'Re: A few details for 30 Clumber court, the park estate' };
  for (const task of [
    { ...taskRow, status: 'queued' }, { ...taskRow, status: 'running' },
    { ...taskRow, draft_sections: { draft: '' } }, { ...taskRow, project_id: null }
  ]) {
    const db = fakeDb({ outbox: [sent], task, project: projectRow });
    assert.equal(await findBriefReply(db as never, input), null);
  }
  const signed = fakeDb({ outbox: [sent], task: taskRow, project: { ...projectRow, signoff_status: 'signed' } });
  assert.equal(await findBriefReply(signed as never, input), null);
  const other = fakeDb({ outbox: [sent], task: taskRow, project: projectRow });
  assert.equal(await findBriefReply(other as never, { ...input, sender: 'other@example.com' }), null);
});

test('a review that cannot be reopened is not treated as handled', async () => {
  const db = fakeDb({ outboxByToken: sent, task: taskRow, project: projectRow });
  const match = await findBriefReply(db as never, {
    recipients: ['team+r-' + outboxId + '@ownsupport.co.uk'], sender: 'mike@example.com', subject: 'Re: anything'
  });
  assert.ok(match);
  const patch = briefReplyPatch(match, { detail: 'Hi John.', sender: 'mike@example.com', parent: null, references: null, mailboxId: null });
  const refused = fakeDb({ update: { data: null, error: { code: '23505', message: 'duplicate key' } } });
  assert.equal(await recordBriefReply(refused as never, match, patch), false);
});
