import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  approvedBody, approvedRevision, authorLabel, documentKinds, documentNextStep, documentOrigin,
  documentStatuses, isDocumentKind, isKnowledgeId, isKnowledgePanel, knowledgeCounts, knowledgeCoverage,
  knowledgeDate, knowledgeExcerpt, knowledgeHref, pendingRevision, reviewImpact, reviewReasonProblem,
  revisionHeading, revisionStatuses, revisionsFor, writerDocumentKind, writerDocumentTitle, writerJobBody,
  writerNextStep, writerOrigin, writerSourceTask, writerStatusLabels,
  type DocumentRevision, type KnowledgeDocument, type WriterDraft
} from '../lib/knowledge.ts';

const owner = '10000000-0000-4000-8000-000000000001';
const staff = '10000000-0000-4000-8000-000000000002';

function doc(overrides: Partial<KnowledgeDocument> = {}): KnowledgeDocument {
  return {
    id: '20000000-0000-4000-8000-000000000001',
    title: 'Refund policy',
    kind: 'policy',
    status: 'approved',
    version: 1,
    review_note: null,
    source_task: null,
    submitted_by: staff,
    created_at: '2026-12-01T10:00:00.000Z',
    updated_at: '2026-12-02T10:00:00.000Z',
    ...overrides
  };
}

function rev(overrides: Partial<DocumentRevision> = {}): DocumentRevision {
  return {
    id: '30000000-0000-4000-8000-000000000001',
    document_id: '20000000-0000-4000-8000-000000000001',
    revision: 1,
    body: 'Refunds within 14 days of delivery.',
    change_note: 'First agreed version.',
    status: 'approved',
    submitted_by: staff,
    submitted_at: '2026-12-01T10:00:00.000Z',
    approved_by: owner,
    approved_at: '2026-12-02T10:00:00.000Z',
    review_note: 'Checked',
    ...overrides
  };
}

test('document kinds and statuses stay explicit', () => {
  assert.equal(isDocumentKind('policy'), true);
  assert.equal(isDocumentKind('policy,terms'), false);
  assert.equal(isDocumentKind('toString'), false);
  assert.equal(documentStatuses.approved, 'Approved for general use');
  assert.equal(revisionStatuses.superseded, 'Replaced by a newer version');
  assert.equal(isKnowledgeId('20000000-0000-4000-8000-000000000001'), true);
  assert.equal(isKnowledgeId('knowledge-1'), false);
  assert.equal(isKnowledgePanel('approve'), true);
  assert.equal(isKnowledgePanel('delete'), false);
});

test('approved text is only the approved current revision, never a pending one', () => {
  const document = doc();
  const revisions = [
    rev(),
    rev({ id: '30000000-0000-4000-8000-000000000002', revision: 2, status: 'needs_review', body: 'Refunds within 30 days.', change_note: 'Extended to 30 days.', approved_at: null, approved_by: null, review_note: null })
  ];
  assert.equal(approvedBody(document, revisions), 'Refunds within 14 days of delivery.');
  assert.equal(approvedRevision(document, revisions)?.revision, 1);
  assert.equal(pendingRevision(document.id, revisions)?.revision, 2);
  assert.deepEqual(revisionsFor(document.id, revisions).map((item) => item.revision), [2, 1]);
  assert.equal(approvedBody(doc({ version: 0, status: 'needs_review' }), [rev({ status: 'needs_review', approved_at: null })]), null);
});

test('coverage names every topic without an approved document', () => {
  const empty = knowledgeCoverage([], []);
  assert.equal(empty.length, Object.keys(documentKinds).length);
  assert.ok(empty.every((row) => row.state === 'missing' && /no approved/i.test(row.detail)));
  assert.equal(knowledgeCounts([], []).covered, 0);
  assert.equal(knowledgeCounts([], []).uncovered, 5);

  const policy = doc();
  const approved = knowledgeCoverage([policy], [rev()]);
  assert.equal(approved.find((row) => row.kind === 'policy')?.state, 'covered');
  assert.match(approved.find((row) => row.kind === 'policy')?.detail ?? '', /1 approved document in use by agents/);
  assert.equal(approved.find((row) => row.kind === 'terms')?.state, 'missing');

  const termsDraft = doc({ id: '20000000-0000-4000-8000-000000000002', kind: 'terms', title: 'Terms', status: 'needs_review', version: 0 });
  const waiting = knowledgeCoverage([policy, termsDraft], [rev(), rev({ id: '30000000-0000-4000-8000-000000000003', document_id: termsDraft.id, status: 'needs_review', approved_at: null })]);
  const terms = waiting.find((row) => row.kind === 'terms');
  assert.equal(terms?.state, 'awaiting');
  assert.equal(terms?.waiting, 1);
  assert.match(terms?.detail ?? '', /waiting for the owner/);

  const withRevision = knowledgeCoverage([policy], [rev(), rev({ id: '30000000-0000-4000-8000-000000000004', revision: 2, status: 'needs_review', approved_at: null })]);
  assert.equal(withRevision.find((row) => row.kind === 'policy')?.state, 'covered');
  assert.equal(withRevision.find((row) => row.kind === 'policy')?.waiting, 1);
  const counts = knowledgeCounts([policy], [rev(), rev({ id: '30000000-0000-4000-8000-000000000004', revision: 2, status: 'needs_review', approved_at: null })]);
  assert.deepEqual(counts, { approved: 1, waiting: 1, pending: 0, covered: 1, uncovered: 4 });
});

test('each document card says the one next step for the role', () => {
  const document = doc();
  const waiting = [rev(), rev({ id: '30000000-0000-4000-8000-000000000002', revision: 2, status: 'needs_review', approved_at: null, submitted_by: owner })];
  assert.match(documentNextStep(document, waiting, true).text, /Revision 2 is waiting for your decision\. Agents still use version 1\./);
  assert.equal(documentNextStep(document, waiting, true).action, 'review');
  assert.match(documentNextStep(document, waiting, false).text, /waiting for the owner\. Agents still use version 1\./);
  assert.equal(documentNextStep(document, waiting, false).action, null);
  assert.match(documentNextStep(document, [rev()], true).text, /In use by agents at version 1\./);
  assert.equal(documentNextStep(document, [rev()], true).action, 'revise');

  const fresh = doc({ version: 0, status: 'needs_review' });
  assert.match(documentNextStep(fresh, [rev({ status: 'needs_review', approved_at: null })], true).text, /Waiting for your approval\. Agents cannot use it until you approve it\./);
  assert.match(documentNextStep(fresh, [rev({ status: 'needs_review', approved_at: null })], false).text, /Waiting for the owner’s approval\. Agents cannot use it yet\./);

  const rejected = doc({ version: 0, status: 'rejected', review_note: 'Not enough detail.' });
  assert.match(documentNextStep(rejected, [rev({ status: 'rejected', approved_at: null, review_note: 'Not enough detail.' })], true).text, /Rejected\. No approved copy exists\./);
  assert.equal(documentNextStep(rejected, [], false).action, 'revise');
});

test('review impact says what changes for agents and what is blocked', () => {
  const document = doc();
  const first = rev({ status: 'needs_review', approved_at: null, revision: 1 });
  const newImpact = reviewImpact(doc({ version: 0, status: 'needs_review' }), first, [first]);
  assert.equal(newImpact.isNew, true);
  assert.match(newImpact.affected, /first approved company policy/);
  assert.match(newImpact.blocked, /no approved copy/);
  assert.match(newImpact.approveLabel, /add to agent reference/);

  const second = rev({ id: '30000000-0000-4000-8000-000000000002', revision: 2, status: 'needs_review', approved_at: null, body: 'Refunds within 30 days.', change_note: 'Owner extended the window.' });
  const replacement = reviewImpact(document, second, [rev(), second]);
  assert.equal(replacement.isNew, false);
  assert.equal(replacement.approved?.revision, 1);
  assert.match(replacement.affected, /Replaces version 1 with revision 2/);
  assert.match(replacement.blocked, /Agents keep using version 1 until you decide/);
  assert.equal(replacement.approveLabel, 'Approve and replace version 1');

  assert.equal(revisionHeading(document, second), 'Revision 2 · replaces version 1');
  assert.equal(revisionHeading(doc({ version: 0, status: 'needs_review' }), first), 'New document · revision 1');
});

test('rejecting needs a short reason; approving keeps the note optional', () => {
  assert.match(reviewReasonProblem('reject', '') ?? '', /short reason/);
  assert.match(reviewReasonProblem('reject', '  no ') ?? '', /short reason/);
  assert.match(reviewReasonProblem('reject', undefined) ?? '', /short reason/);
  assert.equal(reviewReasonProblem('reject', 'Missing the returns address.'), null);
  assert.equal(reviewReasonProblem('approve', ''), null);
  assert.equal(reviewReasonProblem('approve', undefined), null);
  assert.match(reviewReasonProblem('approve', 'a'.repeat(801)) ?? '', /800 characters/);
  assert.match(reviewReasonProblem('reject', 'a'.repeat(801)) ?? '', /800 characters/);
});

test('excerpts and author labels are plain and bounded', () => {
  assert.equal(knowledgeExcerpt('  Refund   policy\nfor clients  '), 'Refund policy for clients');
  const long = knowledgeExcerpt('a'.repeat(300), 40);
  assert.equal(long.length, 40);
  assert.ok(long.endsWith('…'));
  assert.equal(authorLabel(staff, staff, { [staff]: 'sam@example.com' }), 'You');
  assert.equal(authorLabel(owner, staff, { [owner]: 'owner@example.com' }), 'owner@example.com');
  assert.equal(authorLabel(owner, staff, {}), 'Studio team');
  assert.equal(authorLabel(null, staff, {}), 'Studio team');
  assert.match(knowledgeDate('2026-12-02T10:00:00.000Z'), /2 Dec 2026/);
  assert.equal(knowledgeDate(null), '—');
});

test('documents trace back to the decision task, question gap or writer job', () => {
  const tasks = {
    '40000000-0000-4000-8000-000000000001': { id: '40000000-0000-4000-8000-000000000001', title: 'Document the decision: Late drawing policy' },
    '40000000-0000-4000-8000-000000000002': { id: '40000000-0000-4000-8000-000000000002', title: 'Knowledge gap: Do you install garden lighting?' }
  };
  const decision = documentOrigin({ source_task: '40000000-0000-4000-8000-000000000001' }, tasks);
  assert.equal(decision.kind, 'decision');
  assert.match(decision.label, /Decision task: Late drawing policy/);
  assert.equal(decision.href, '/?task=40000000-0000-4000-8000-000000000001#review');
  const gap = documentOrigin({ source_task: '40000000-0000-4000-8000-000000000002' }, tasks);
  assert.equal(gap.kind, 'gap');
  assert.match(gap.label, /Knowledge gap request: Do you install garden lighting\?/);
  const missingTask = documentOrigin({ source_task: '40000000-0000-4000-8000-000000000009' }, tasks);
  assert.equal(missingTask.kind, 'writer');
  assert.equal(missingTask.label, 'Documentation writer draft');
  assert.ok(missingTask.href?.includes('task=40000000-0000-4000-8000-000000000009'));
  const manual = documentOrigin({ source_task: null }, tasks);
  assert.equal(manual.kind, 'manual');
  assert.equal(manual.href, null);
});

test('writer jobs describe their origin, draft and next step', () => {
  const decision: WriterDraft = {
    id: '50000000-0000-4000-8000-000000000001',
    title: 'Document the decision: Late drawings',
    detail: 'Source task 40000000-0000-4000-8000-000000000001\n\nResult:\nAgreed steps.',
    status: 'review',
    draft_sections: { draft: '# Late drawings\nConfirm in writing.' },
    result: null,
    created_at: '2026-12-29T10:00:00.000Z'
  };
  assert.equal(writerSourceTask(decision.detail), '40000000-0000-4000-8000-000000000001');
  assert.equal(writerSourceTask('No source task named.'), null);
  assert.deepEqual(writerOrigin(decision), { label: 'From a decision task', questionGap: false, sourceTask: '40000000-0000-4000-8000-000000000001' });
  assert.equal(writerDocumentTitle(decision), 'Late drawings');
  assert.equal(writerDocumentKind(decision), 'process');
  assert.equal(writerJobBody(decision), '# Late drawings\nConfirm in writing.');
  assert.match(writerNextStep(decision), /Read the draft\. Save it as a review document/);

  const gap: WriterDraft = {
    id: '50000000-0000-4000-8000-000000000002',
    title: 'Knowledge gap: Do you install garden lighting?',
    detail: 'A customer asked this question and no approved Knowledge document covers it.',
    status: 'queued',
    draft_sections: null,
    result: null
  };
  assert.equal(writerOrigin(gap).questionGap, true);
  assert.equal(writerDocumentTitle(gap), 'Do you install garden lighting?');
  assert.equal(writerDocumentKind(gap), 'guide');
  assert.equal(writerJobBody(gap), '');
  assert.match(writerNextStep(gap), /Pat Mabaq has the job/);
  assert.match(writerNextStep({ ...gap, status: 'failed' }), /could not finish/);
  assert.equal(writerStatusLabels.review, 'Draft ready');
});

test('knowledge links carry URL state for dialogs and anchors', () => {
  const id = '20000000-0000-4000-8000-000000000001';
  assert.equal(knowledgeHref({ notice: 'approved', document: id, anchor: `knowledge-${id}` }),
    `/knowledge?notice=approved&document=${id}#knowledge-${id}`);
  assert.equal(knowledgeHref({ panel: 'ask', anchor: 'knowledge-writer' }), '/knowledge?panel=ask#knowledge-writer');
  assert.equal(knowledgeHref({ panel: 'writer', writer: '50000000-0000-4000-8000-000000000001' }),
    '/knowledge?panel=writer&writer=50000000-0000-4000-8000-000000000001');
  assert.equal(knowledgeHref({}), '/knowledge');
});

test('the review action and migration enforce owner-only decisions and a reject reason', async () => {
  const actions = await readFile(new URL('../app/knowledge/actions.ts', import.meta.url), 'utf8');
  const migration = await readFile(new URL('../supabase/migrations/20261230120000_knowledge_review_guard.sql', import.meta.url), 'utf8');
  assert.match(actions, /if \(!owner\) redirect\(knowledgeHref\(\{ notice: 'denied'/);
  assert.match(actions, /reviewReasonProblem\(decision, rawNote\)/);
  assert.match(actions, /studio_review_document/);
  assert.match(migration, /if decision = 'reject' and \(clean_note is null or char_length\(clean_note\) < 3\) then return false; end if;/);
  assert.match(migration, /regexp_replace\(doc_body, '\[\[:space:\]\]', '', 'g'\) = ''/);
});
