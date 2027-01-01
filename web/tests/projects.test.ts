import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clientLinkPreview
} from '../lib/client-portal.ts';
import {
  parseProjectPanel, projectAttention, projectAttentionCounts, projectAttentionLine, projectEnquiryHref,
  projectNewTaskHref, projectPanelHref, projectProgressText, signoffSteps, stageOverview,
  type Project, type ProjectReview
} from '../lib/project.ts';
import { decisionGuidance, decisionImpact, decisionSummary, type ProjectDecision } from '../lib/project-decisions.ts';

const today = '2026-12-29';
const projectId = '11111111-1111-4111-8111-111111111111';

const baseProject: Project = {
  id: projectId, title: 'Garden Room Residence', project_type: 'Residential',
  description: 'Refresh the ground floor and garden room.', rooms: [], location: 'West Bridgford',
  budget: null, budget_label: null, start_date: null, target_date: null, client_name: null, client_company: null,
  team: [], current_stage: 3, progress: 58, status: 'active', open_snags: 1, renders_url: null,
  signoff_status: null, signoff_note: null, source_ref: 'ENQ-024',
  source_enquiry_id: '22222222-2222-4222-8222-222222222222', source_brief: 'Refresh the ground floor.', version: 1
};

const makeDecision = (over: Partial<ProjectDecision> = {}): ProjectDecision => ({
  id: '33333333-3333-4333-8333-333333333333', title: 'Pendant position', detail: 'Move the pendant left.',
  kind: 'design', needed_by: null, blocks_work: false, cost_impact_pence: null, programme_days: null,
  status: 'open', outcome_evidence: null, outcome_on: null, drawing: null, version: 1, ...over
});

test('decision impact separates unconfirmed blanks from a recorded zero', () => {
  const blank = decisionImpact(null, null);
  assert.equal(blank.cost, 'Cost impact to confirm');
  assert.equal(blank.programme, 'Programme impact to confirm');
  assert.equal(blank.unconfirmed, true);

  const zero = decisionImpact(0, 0);
  assert.equal(zero.cost, 'No extra cost');
  assert.equal(zero.programme, 'No extra time');
  assert.equal(zero.unconfirmed, false);

  const change = decisionImpact(45000, 3);
  assert.equal(change.cost, '+£450.00 extra cost');
  assert.equal(change.programme, '+3 working days');
  assert.equal(change.unconfirmed, false);

  const saving = decisionImpact(-12050, -1);
  assert.equal(saving.cost, '£120.50 saving');
  assert.equal(saving.programme, '-1 working day');
  assert.equal(decisionImpact(100, null).unconfirmed, true);
});

test('decision guidance names the owner, overdue blockers and evidence', () => {
  const overdue = decisionGuidance(makeDecision({ blocks_work: true, needed_by: '2026-12-20', cost_impact_pence: 45000, programme_days: 3 }), today, true);
  assert.equal(overdue.statusLabel, 'Overdue blocker');
  assert.equal(overdue.tone, 'urgent');
  assert.equal(overdue.who, 'owner');
  assert.equal(overdue.ownerOnly, true);
  assert.equal(overdue.action, 'Record outcome');
  assert.match(overdue.nextStep, /Record the client outcome/);
  assert.match(overdue.evidenceNeeded ?? '', /unblock work/);

  const staff = decisionGuidance(makeDecision({ blocks_work: true }), today, false);
  assert.equal(staff.action, 'Edit decision');
  assert.match(staff.nextStep, /owner records the outcome/);
  assert.equal(staff.statusLabel, 'Blocking work');

  const open = decisionGuidance(makeDecision({ needed_by: '2027-01-05' }), today, true);
  assert.equal(open.statusLabel, 'Open');
  assert.equal(open.tone, 'attention');

  const closed = decisionGuidance(makeDecision({
    status: 'approved', outcome_evidence: 'Client email of 8 December', outcome_on: '2026-12-08', cost_impact_pence: 0, programme_days: 0
  }), today, true);
  assert.equal(closed.statusLabel, 'Approved');
  assert.equal(closed.tone, 'clear');
  assert.equal(closed.action, null);
  assert.equal(closed.ownerOnly, false);
  assert.match(closed.nextStep, /No action needed/);
  assert.equal(closed.impact.cost, 'No extra cost');
  assert.equal(closed.impact.programme, 'No extra time');
});

test('decision summary counts open, blocking and overdue', () => {
  const rows = [
    makeDecision({ id: 'a', blocks_work: true, needed_by: '2026-12-01' }),
    makeDecision({ id: 'b', needed_by: '2026-12-30' }),
    makeDecision({ id: 'c', needed_by: '2026-12-20' }),
    makeDecision({ id: 'd', status: 'approved', blocks_work: true, needed_by: '2026-12-01' })
  ];
  assert.deepEqual(decisionSummary(rows, today), { open: 3, blocking: 1, overdue: 2 });
});

test('project attention puts blockers first and links to the right panel', () => {
  const blocked = makeDecision({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', title: 'Move the pendant', blocks_work: true, needed_by: '2026-12-27' });
  const ordinary = makeDecision({ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', title: 'Cushion palette', needed_by: '2027-01-10' });
  const items = projectAttention({ project: baseProject, decisions: [ordinary, blocked], owner: true, today });
  assert.equal(items[0].key, `decision-${blocked.id}`);
  assert.equal(items[0].tone, 'urgent');
  assert.match(items[0].title, /^Overdue decision: Move the pendant/);
  assert.match(items[0].why, /Was needed by/);
  assert.ok(items[0].href.includes('panel=decision-outcome'));
  assert.ok(items[0].href.includes(`decision=${blocked.id}`));
  assert.equal(items[0].action, 'Record outcome');
  const rest = items.find((item) => item.key === 'decisions-open');
  assert.ok(rest);
  assert.match(rest.title, /^1 more open decision needs an outcome/);
  assert.equal(rest.href, '#decisions');

  const staffItems = projectAttention({ project: baseProject, decisions: [blocked], owner: false, today });
  assert.equal(staffItems[0].action, 'View decision');
  assert.equal(staffItems[0].href, `#decision-${blocked.id}`);

  const counts = projectAttentionCounts(items);
  assert.equal(counts.urgent, 1);
  assert.ok(counts.attention >= 1);
  assert.match(projectAttentionLine(items), /urgent item needs action/);
  assert.equal(projectAttentionLine([]), 'Nothing needs attention right now.');
});

test('project attention shows review facts, missing facts and drawings only when relevant', () => {
  const proposalReview: ProjectReview = {
    id: '44444444-4444-4444-8444-444444444444', status: 'review', project_version: baseProject.version,
    project_proposal: { rooms: { value: ['Kitchen', 'Garden room'], evidence: 'Kitchen and garden room.' } }
  };
  const ownerItems = projectAttention({ project: baseProject, review: proposalReview, owner: true, today });
  const brief = ownerItems.find((item) => item.key === 'brief-facts');
  assert.ok(brief);
  assert.match(brief.title, /1 brief fact is waiting for confirmation/);
  assert.match(brief.why, /rooms/);
  assert.ok(brief.href.includes('panel=supervisor-apply'));
  assert.equal(brief.ownerOnly, false);
  const missing = ownerItems.find((item) => item.key === 'missing-facts');
  assert.ok(missing);
  assert.equal(missing.action, 'Answer question');
  assert.match(missing.href, /panel=supervisor-answer&field=/);
  assert.match(missing.why, /owner only/);

  const staffMissing = projectAttention({ project: baseProject, owner: false, today }).find((item) => item.key === 'missing-facts');
  assert.ok(staffMissing);
  assert.equal(staffMissing.action, 'View questions');
  assert.equal(staffMissing.href, '#supervisor');

  const stale = projectAttention({ project: baseProject, review: { ...proposalReview, project_version: 99 }, owner: true, today });
  assert.equal(stale.some((item) => item.key === 'brief-facts'), false);

  const withDrawing = projectAttention({
    project: baseProject, owner: true, today,
    drawings: [{ id: 'd1', drawing_ref: 'DWG-01', revision: 'P02', issued_on: '2026-12-01', voided_at: null }]
  });
  assert.equal(withDrawing.some((item) => item.key === 'drawings-none'), false);
  assert.equal(ownerItems.some((item) => item.key === 'drawings-none'), true);
  const early = projectAttention({ project: { ...baseProject, current_stage: 1, progress: 10 }, owner: true, today });
  assert.equal(early.some((item) => item.key === 'drawings-none'), false);
});

test('project attention covers sign-off readiness for owner and staff', () => {
  const snags = projectAttention({ project: baseProject, owner: false, today }).find((item) => item.key === 'snags');
  assert.ok(snags);
  assert.match(snags.title, /1 open snag before sign-off/);
  assert.equal(snags.action, 'Edit project');
  assert.ok(snags.href.includes('panel=project-edit'));

  const unconfirmed = projectAttention({ project: { ...baseProject, open_snags: null }, owner: true, today }).find((item) => item.key === 'snags');
  assert.equal(unconfirmed?.title, 'Open snag count not confirmed');

  const earlyClear: Project = { ...baseProject, open_snags: 0, progress: 58, current_stage: 3, signoff_status: null };
  assert.equal(projectAttention({ project: earlyClear, owner: true, today }).some((item) => item.key === 'signoff-ready'), false);

  const ready: Project = { ...baseProject, open_snags: 0, progress: 60, signoff_status: null };
  const readyItem = projectAttention({ project: ready, owner: false, today }).find((item) => item.key === 'signoff-ready');
  assert.ok(readyItem);
  assert.equal(readyItem.action, 'Mark sign-off requested');
  assert.ok(readyItem.href.includes('panel=signoff-request'));
  assert.ok(readyItem.href.includes('#sign-off'));

  const pending: Project = { ...baseProject, open_snags: 0, signoff_status: 'pending' };
  const ownerPending = projectAttention({ project: pending, owner: true, today }).find((item) => item.key === 'signoff-pending');
  assert.ok(ownerPending);
  assert.equal(ownerPending.action, 'Record sign-off');
  assert.equal(ownerPending.ownerOnly, true);
  assert.ok(ownerPending.href.includes('panel=signoff-record'));
  const staffPending = projectAttention({ project: pending, owner: false, today }).find((item) => item.key === 'signoff-pending');
  assert.ok(staffPending);
  assert.equal(staffPending.title, 'Waiting for the owner to record sign-off');
  assert.equal(staffPending.action, 'View sign-off');
  assert.equal(staffPending.href, '#sign-off');
  assert.equal(staffPending.tone, 'info');

  const paused = projectAttention({ project: { ...baseProject, status: 'paused' }, owner: true, today }).find((item) => item.key === 'paused');
  assert.ok(paused);
  assert.equal(paused.tone, 'info');
});

test('project attention uses hash links in preview and never claims clear when signed', () => {
  const previewItems = projectAttention({ project: baseProject, owner: true, today, preview: true });
  assert.ok(previewItems.length > 0);
  assert.ok(previewItems.every((item) => item.href.startsWith('#')));

  const signedProject: Project = {
    ...baseProject, rooms: ['Kitchen'], description: 'Complete.', location: 'West Bridgford', budget: '£10,000',
    budget_label: 'Interiors', start_date: '2026-01-05', target_date: '2026-06-01', client_name: 'Alex Sample',
    client_company: 'Sample Ltd', team: ['John Neal — Design Director'], current_stage: 6, progress: 100,
    status: 'completed', open_snags: 0, signoff_status: 'signed', signoff_note: 'Client sign-off via project link — Alex Sample'
  };
  assert.deepEqual(projectAttention({ project: signedProject, owner: true, today }), []);
  assert.equal(projectAttentionLine([]), 'Nothing needs attention right now.');
});

test('stages, progress and sign-off steps stay readable', () => {
  const stages = stageOverview(baseProject);
  assert.equal(stages.length, 7);
  assert.deepEqual(stages.map((stage) => stage.state), ['done', 'done', 'done', 'current', 'future', 'future', 'future']);
  assert.ok(stageOverview({ current_stage: 6, status: 'completed' }).every((stage) => stage.state === 'done'));
  assert.equal(projectProgressText(baseProject), 'Stage 4 of 7 · 3D Visualisation · 58% complete');
  assert.equal(projectProgressText({ current_stage: 6, progress: 100, status: 'completed' }), 'Completed · all seven stages done');

  const waiting = signoffSteps({ ...baseProject, open_snags: 1, progress: 70, signoff_status: null });
  assert.deepEqual(waiting.map((step) => step.state), ['blocked', 'done', 'waiting', 'waiting']);
  assert.equal(waiting[0].who, 'staff');
  assert.equal(waiting[3].who, 'owner');

  const ready = signoffSteps({ ...baseProject, open_snags: 0, progress: 70, signoff_status: null });
  assert.deepEqual(ready.map((step) => step.state), ['done', 'done', 'next', 'waiting']);

  const signed = signoffSteps({ ...baseProject, open_snags: 0, status: 'completed', progress: 100, current_stage: 6, signoff_status: 'signed', signoff_note: 'Approved by email on 20 December' });
  assert.deepEqual(signed.map((step) => step.state), ['done', 'done', 'done', 'done']);
  assert.equal(signed[3].detail, 'Approved by email on 20 December');
});

test('project links prefill Today and the source enquiry', () => {
  assert.equal(projectEnquiryHref(baseProject), `/enquiries?enquiry=${baseProject.source_enquiry_id}`);
  assert.equal(projectEnquiryHref({ source_enquiry_id: null, source_ref: 'ENQ-024' }), '/search?q=ENQ-024');
  assert.equal(projectEnquiryHref({ source_enquiry_id: null, source_ref: null }), null);
  assert.equal(projectNewTaskHref(baseProject), '/?new=1&lane=Home&reference=ENQ-024#new-task');
  assert.match(projectNewTaskHref({ source_ref: null, title: 'Loft study', project_type: 'Commercial' }), /lane=Commercial&reference=Loft\+study/);
});

test('project panel URLs parse only known panels, ids and fields', () => {
  const decision = '55555555-5555-4555-8555-555555555555';
  const href = projectPanelHref(projectId, 'decision-outcome', { decision, hash: `decision-${decision}` });
  assert.equal(href, `/projects/${projectId}?panel=decision-outcome&decision=${decision}#decision-${decision}`);
  assert.ok(projectPanelHref(projectId, 'supervisor-answer', { field: 'rooms', hash: 'supervisor' }).includes('field=rooms'));
  assert.deepEqual(parseProjectPanel({ panel: 'decision-edit', decision, field: 'rooms' }),
    { panel: 'decision-edit', decision, issue: undefined, field: 'rooms' });
  assert.equal(parseProjectPanel({ panel: 'not-a-panel' }), null);
  assert.equal(parseProjectPanel({}), null);
  const badId = parseProjectPanel({ panel: 'decision-outcome', decision: 'not-an-id', field: 'unknown' });
  assert.deepEqual(badId, { panel: 'decision-outcome', decision: undefined, issue: undefined, field: undefined });
});

test('client link preview keeps only client-designated fields', () => {
  const privateUpdate = {
    id: 'u1', title: 'Samples arrived', note: 'Oak and brass are on site.', image_url: 'https://images.example.com/a.jpg',
    visible: true, created_at: '2026-12-10T09:00:00Z', supplier: 'Secret Supplier', cost_impact_pence: 45000
  };
  const hiddenUpdate = { ...privateUpdate, id: 'u2', title: 'Internal only', note: 'Not for the client', visible: false };
  const hiddenImageUpdate = { ...privateUpdate, id: 'u3', title: 'Draft', image_url: 'http://images.example.com/b.jpg' };
  const preview = clientLinkPreview({
    project: { title: 'Garden Room Residence', current_stage: 2, progress: 44, payment_status: 'deposit_due', signoff_status: null },
    stageLabels: ['Discovery', 'Concept', 'Design Development'],
    nextStep: '   ',
    updates: [privateUpdate, hiddenUpdate, hiddenImageUpdate] as never,
    decisions: [
      { id: 'd1', title: 'Pendant position', detail: 'Move the pendant left.', status: 'open', client_visible: true, needed_by: '2027-01-05', cost_impact_pence: 45000 },
      { id: 'd2', title: 'Hidden decision', detail: 'Private', status: 'open', client_visible: false, needed_by: null },
      { id: 'd3', title: 'Closed decision', detail: 'Done', status: 'approved', client_visible: true, needed_by: null },
      { id: 'd4', title: 'No detail', detail: '', status: 'open', client_visible: true, needed_by: null }
    ] as never
  });
  assert.equal(preview.title, 'Garden Room Residence');
  assert.equal(preview.stage, 'Design Development');
  assert.equal(preview.progress, 44);
  assert.equal(preview.nextStep, null);
  assert.equal(preview.payment, 'Deposit due');
  assert.match(preview.signoff, /closed until the studio requests it/);
  assert.equal(preview.updates.length, 2);
  assert.deepEqual(Object.keys(preview.updates[0]).sort(), ['date', 'hasPhoto', 'note', 'title']);
  assert.equal(preview.updates[0].hasPhoto, true);
  assert.equal(preview.updates[1].hasPhoto, false);
  assert.ok(!('supplier' in preview.updates[0]));
  assert.ok(!('cost_impact_pence' in preview.updates[0]));
  assert.deepEqual(preview.decisions, [{ title: 'Pendant position', detail: 'Move the pendant left.', neededBy: '2027-01-05' }]);
  assert.ok(!('cost_impact_pence' in preview.decisions[0]));

  const withNext = clientLinkPreview({
    project: { title: 'Test', current_stage: 0, progress: 0, payment_status: 'not_set', signoff_status: 'pending' },
    stageLabels: ['Discovery'],
    nextStep: '  Review the samples.  ',
    updates: [], decisions: []
  });
  assert.equal(withNext.nextStep, 'Review the samples.');
  assert.match(withNext.signoff, /open while the project is pending/);
});
