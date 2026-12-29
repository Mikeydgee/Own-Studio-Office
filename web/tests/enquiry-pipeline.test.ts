import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  enquiryFilterOf, enquiryFilters, enquiryFlags, enquiryStep, enquirySummary, linkEnquiryProjects,
  parseEnquiryFilter, visibleEnquiryFlags, type EnquiryStepInput
} from '../lib/enquiry-pipeline.ts';
import type { QuoteDocumentRecord } from '../lib/quote-document.ts';

const document = (version: number, status: QuoteDocumentRecord['status'], extra: Partial<QuoteDocumentRecord> = {}): QuoteDocumentRecord => ({
  id: `doc-${version}`, enquiry_id: 'e1', version, total_pence: 2_400_000,
  sent_on: '2026-12-08', valid_until: '2027-01-07', status, created_at: '2026-12-08T10:00:00Z', ...extra
});

const ownerInput = (overrides: Partial<EnquiryStepInput> = {}): EnquiryStepInput => ({
  status: 'new', pipelineKnown: true, owner: true, outbound: true, documents: [], documentsKnown: true,
  quotePence: null, quoteSentOn: null, project: null, skipped: false, skippedAt: null,
  hasEmail: true, receivedAt: '2026-12-08T10:00:00Z', today: '2026-12-11', ...overrides
});

test('filters parse safe values and map each pipeline state', () => {
  assert.deepEqual(enquiryFilters.map((filter) => filter.key), ['all', 'new', 'active', 'won', 'lost']);
  assert.equal(parseEnquiryFilter('active'), 'active');
  assert.equal(parseEnquiryFilter('won'), 'won');
  assert.equal(parseEnquiryFilter('not-a-filter'), 'all');
  assert.equal(parseEnquiryFilter(undefined), 'all');
  assert.equal(enquiryFilterOf('new'), 'new');
  assert.equal(enquiryFilterOf('contacted'), 'active');
  assert.equal(enquiryFilterOf('brief_sent'), 'active');
  assert.equal(enquiryFilterOf('quoted'), 'active');
  assert.equal(enquiryFilterOf('won'), 'won');
  assert.equal(enquiryFilterOf('lost'), 'lost');
  assert.equal(enquiryFilterOf(null), 'unknown');
});

test('the list summary is short, clean and honest when the brief is empty', () => {
  assert.equal(enquirySummary('  Kitchen\n\nand snug refresh.  '), 'Kitchen and snug refresh.');
  assert.equal(enquirySummary(null), 'No brief was supplied with this enquiry.');
  const long = 'We would like advice on the layout, colour and lighting for a south-facing living room and a connected snug. '.repeat(4);
  const summary = enquirySummary(long, 100);
  assert.ok(summary.length <= 101, 'summary is limited');
  assert.ok(summary.endsWith('…'), 'summary is visibly shortened');
  assert.ok(!/\s…$/.test(summary), 'no dangling space before the ellipsis');
});

test('staff steps stay staff-safe and never mention money or proposal PDFs', () => {
  const newStep = enquiryStep(ownerInput({
    owner: false, quotePence: 2_400_000, documents: [document(1, 'sent')], status: 'new'
  }));
  assert.equal(newStep.state, 'No reply yet');
  assert.equal(newStep.wait, 'team');
  assert.equal(newStep.action, 'task');
  assert.equal(newStep.ownerOnly, false);
  assert.match(newStep.reason, /3 days ago/);
  assert.match(newStep.reason, /8 Dec/);
  assert.doesNotMatch(`${newStep.reason} ${newStep.nextStep}`, /£|PDF|2,400/);

  const briefStep = enquiryStep(ownerInput({ owner: false, status: 'brief_sent', quotePence: 2_400_000, documents: [document(1, 'draft')] }));
  assert.equal(briefStep.state, 'Quote needed');
  assert.equal(briefStep.wait, 'owner');
  assert.equal(briefStep.ownerOnly, true);
  assert.equal(briefStep.action, 'none');
  assert.doesNotMatch(`${briefStep.reason} ${briefStep.nextStep}`, /£|PDF/);

  const quoted = enquiryStep(ownerInput({ owner: false, status: 'quoted', quotePence: 2_400_000, documents: [document(1, 'draft')] }));
  assert.equal(quoted.state, 'Quote sent');
  assert.equal(quoted.wait, 'customer');
  assert.equal(quoted.action, 'none');
  assert.doesNotMatch(`${quoted.reason} ${quoted.nextStep}`, /£|PDF|2,400/);

  const won = enquiryStep(ownerInput({ owner: false, status: 'won' }));
  assert.equal(won.action, 'project');
  assert.equal(won.tone, 'good');
  const lost = enquiryStep(ownerInput({ owner: false, status: 'lost' }));
  assert.equal(lost.action, 'none');
  assert.equal(lost.tone, 'done');
});

test('owner steps name the exact missing piece and one next action', () => {
  const fresh = enquiryStep(ownerInput());
  assert.equal(fresh.state, 'No reply yet');
  assert.equal(fresh.action, 'pipeline');
  assert.equal(fresh.wait, 'owner');
  assert.equal(fresh.ownerOnly, true);
  assert.match(fresh.nextStep, /Reply to the enquiry/);

  const noEmail = enquiryStep(ownerInput({ hasEmail: false }));
  assert.equal(noEmail.action, 'pipeline');
  assert.match(noEmail.nextStep, /No email address is on record/);

  const contacted = enquiryStep(ownerInput({ status: 'contacted' }));
  assert.equal(contacted.state, 'Reply sent');
  assert.equal(contacted.action, 'pipeline');

  const brief = enquiryStep(ownerInput({ status: 'brief_sent' }));
  assert.equal(brief.state, 'Quote needed');
  assert.equal(brief.action, 'quote');

  const missingAmount = enquiryStep(ownerInput({ status: 'quoted', quotePence: null }));
  assert.equal(missingAmount.state, 'Quote amount missing');
  assert.equal(missingAmount.action, 'quote');

  const noPdf = enquiryStep(ownerInput({ status: 'quoted', quotePence: 2_400_000, quoteSentOn: '2026-12-05' }));
  assert.equal(noPdf.state, 'Proposal PDF not made');
  assert.equal(noPdf.action, 'proposal');
  assert.match(noPdf.reason, /£24,000/);
  assert.match(noPdf.reason, /5 Dec/);
  assert.match(noPdf.nextStep, /Create the proposal PDF/);

  const won = enquiryStep(ownerInput({ status: 'won' }));
  assert.equal(won.action, 'project');
  assert.equal(won.ownerOnly, false);
  const lost = enquiryStep(ownerInput({ status: 'lost' }));
  assert.equal(lost.action, 'growth');
  assert.equal(lost.ownerOnly, true);
});

test('proposal document states each give one honest next step', () => {
  const quoted = { status: 'quoted' as const, quotePence: 2_400_000, quoteSentOn: '2026-12-05' };

  const draft = enquiryStep(ownerInput({ ...quoted, documents: [document(2, 'draft')] }));
  assert.equal(draft.state, 'Proposal ready to send');
  assert.equal(draft.action, 'send');
  assert.equal(draft.wait, 'owner');
  assert.match(draft.reason, /version 2/);

  const emailOff = enquiryStep(ownerInput({ ...quoted, outbound: false, documents: [document(1, 'draft')] }));
  assert.equal(emailOff.state, 'Proposal ready to send');
  assert.equal(emailOff.action, 'none');
  assert.equal(emailOff.wait, 'none');
  assert.match(emailOff.reason, /Email sending is not configured/);

  const queued = enquiryStep(ownerInput({ ...quoted, documents: [document(1, 'queued')] }));
  assert.equal(queued.state, 'Proposal queued');
  assert.equal(queued.wait, 'worker');
  assert.equal(queued.action, 'none');

  const attention = enquiryStep(ownerInput({ ...quoted, documents: [document(1, 'attention', { failure_reason: 'Mailbox refused the attachment' })] }));
  assert.equal(attention.state, 'Proposal send needs attention');
  assert.equal(attention.reason, 'Mailbox refused the attachment');
  assert.equal(attention.action, 'retry');

  const sent = enquiryStep(ownerInput({ ...quoted, documents: [document(1, 'sent'), document(3, 'draft'), document(2, 'sent')] }));
  assert.equal(sent.state, 'Proposal ready to send');
  assert.match(sent.reason, /version 3/);

  const onlySent = enquiryStep(ownerInput({ ...quoted, documents: [document(1, 'sent', { sent_on: '2026-12-06' })] }));
  assert.equal(onlySent.state, 'Quote awaiting reply');
  assert.equal(onlySent.wait, 'customer');
  assert.equal(onlySent.action, 'followups');
  assert.match(onlySent.reason, /6 Dec/);

  const unknown = enquiryStep(ownerInput({ ...quoted, documentsKnown: false }));
  assert.equal(unknown.state, 'Quote recorded');
  assert.equal(unknown.action, 'none');
  assert.match(unknown.reason, /could not be loaded/);
});

test('projects, skipped leads and missing pipeline data take priority', () => {
  const projectStep = enquiryStep(ownerInput({
    status: 'new', project: { id: 'p1', title: 'Garden room' }, skipped: true
  }));
  assert.equal(projectStep.state, 'Project created');
  assert.equal(projectStep.action, 'project');
  assert.equal(projectStep.ownerOnly, false);
  assert.match(projectStep.reason, /Garden room/);

  const skipped = enquiryStep(ownerInput({ status: 'contacted', skipped: true, skippedAt: '2026-12-09T10:00:00Z' }));
  assert.equal(skipped.state, 'Not a lead');
  assert.equal(skipped.action, 'none');
  assert.equal(skipped.tone, 'done');
  assert.match(skipped.reason, /9 Dec/);

  const staffSkipped = enquiryStep(ownerInput({ owner: false, status: 'new', skipped: true }));
  assert.equal(staffSkipped.state, 'No reply yet', 'staff never get the owner-only skip state');

  const unknown = enquiryStep(ownerInput({ pipelineKnown: false }));
  assert.equal(unknown.state, 'Status unavailable');
  assert.equal(unknown.action, 'none');
  assert.equal(enquiryStep(ownerInput({ owner: false, pipelineKnown: false })).state, 'Status unavailable');
});

test('flags show what is missing and keep owner-only detail out of staff view', () => {
  const ownerFlags = enquiryFlags({
    status: 'quoted', pipelineKnown: true, owner: true, outbound: false,
    documents: [], documentsKnown: true, quotePence: 2_400_000,
    project: { id: 'p1', title: 'Garden room' }, lead: { id: 'l1', name: 'Lead', stage: 'proposal', valuePence: 100, nextStep: null, nextOn: null },
    skipped: false, taskCount: 2, countsKnown: true, hasEmail: false
  });
  const ownerKeys = ownerFlags.map((flag) => flag.key);
  assert.deepEqual(ownerKeys, ['project', 'tasks', 'no-email', 'email-off', 'lead', 'quote', 'pdf-missing']);
  assert.equal(ownerFlags.find((flag) => flag.key === 'quote')?.label, '£24,000 quote');
  assert.equal(ownerFlags.find((flag) => flag.key === 'lead')?.label, 'Lead · Proposal');
  assert.equal(ownerFlags.find((flag) => flag.key === 'tasks')?.label, '2 tasks linked');

  const staffFlags = visibleEnquiryFlags(ownerFlags, false).map((flag) => flag.key);
  assert.deepEqual(staffFlags, ['project', 'tasks', 'no-email', 'email-off']);

  const draftFlags = enquiryFlags({
    status: 'quoted', pipelineKnown: true, owner: true, outbound: true,
    documents: [document(2, 'draft')], documentsKnown: true, quotePence: 2_400_000, hasEmail: true
  }).map((flag) => flag.key);
  assert.deepEqual(draftFlags, ['quote', 'pdf-draft']);

  const attentionFlags = enquiryFlags({
    status: 'quoted', pipelineKnown: true, owner: true, outbound: true,
    documents: [document(1, 'attention')], documentsKnown: true, quotePence: 2_400_000, hasEmail: true
  }).map((flag) => flag.key);
  assert.deepEqual(attentionFlags, ['quote', 'pdf-attention']);

  const closed = enquiryFlags({
    status: 'won', pipelineKnown: true, owner: true, outbound: false,
    documents: [], documentsKnown: true, quotePence: null, skipped: false, countsKnown: false, taskCount: 3, hasEmail: true
  }).map((flag) => flag.key);
  assert.deepEqual(closed, [], 'won work hides email-off and unknown task counts');

  const skipped = enquiryFlags({
    status: 'contacted', pipelineKnown: true, owner: true, outbound: true,
    quotePence: null, skipped: true, lead: { id: 'l', name: 'x', stage: 'new', valuePence: null, nextStep: null, nextOn: null }, hasEmail: true
  }).map((flag) => flag.key);
  assert.deepEqual(skipped, ['skipped']);
});

test('projects link by enquiry id first, then by matching reference', () => {
  const projects = [
    { id: 'p-id', title: 'Direct project', source_ref: 'ENQ-001', source_enquiry_id: 'e1' },
    { id: 'p-ref', title: 'Reference project', source_ref: 'ENQ-002', source_enquiry_id: null },
    { id: 'p-other', title: 'Other enquiry project', source_ref: 'ENQ-003', source_enquiry_id: 'e9' }
  ];
  const linked = linkEnquiryProjects([
    { id: 'e1', reference: 'ENQ-001' },
    { id: 'e2', reference: 'ENQ-002' },
    { id: 'e3', reference: 'ENQ-003' },
    { id: 'e4', reference: '' }
  ], projects);
  assert.equal(linked.e1?.id, 'p-id');
  assert.equal(linked.e2?.id, 'p-ref');
  assert.equal(linked.e3, undefined, 'a project owned by another enquiry is never matched by reference');
  assert.equal(linked.e4, undefined);
  assert.deepEqual(linkEnquiryProjects([{ id: 'e1', reference: 'ENQ-001' }], []), {});
});
