import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  authorLabel, brandLibraryGroups, brandLibrarySummary, emailUseCases, filterTemplateRecords,
  hasInvalidMergeToken, isEmailUseCase, mergeFieldLabel, mergeFields, normaliseMergeTokens,
  parseTemplatePanel, parseTemplateQuery, parseTemplateRevision, parseTemplateUseCase, renderEmail,
  sampleTemplateValues, templateHref, templateNextStep, templatePreviewParts,
  templateRevisionCompare, templateSendsFor, templateFieldReport as report,
  type EmailTemplateRecord, type EmailTemplateRevision, type TemplateSendRow
} from '../lib/email-template.ts';

const templates: EmailTemplateRecord[] = [
  {
    id: '10000000-0000-4000-8000-000000000001', name: 'Quote follow-up', use_case: 'quote', status: 'approved',
    version: 2, review_note: null, created_by: 'staff', created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-10T10:00:00Z'
  },
  {
    id: '10000000-0000-4000-8000-000000000002', name: 'Payment reminder', use_case: 'payment', status: 'approved',
    version: 1, review_note: null, created_by: 'owner', created_at: '2026-12-02T10:00:00Z', updated_at: '2026-12-11T10:00:00Z'
  },
  {
    id: '10000000-0000-4000-8000-000000000003', name: 'Draft welcome', use_case: 'enquiry_reply', status: 'needs_review',
    version: 0, review_note: null, created_by: 'staff', created_at: '2026-12-03T10:00:00Z', updated_at: '2026-12-12T10:00:00Z'
  },
  {
    id: '10000000-0000-4000-8000-000000000004', name: 'First quote', use_case: 'quote', status: 'rejected',
    version: 0, review_note: 'Too long for a first reply', created_by: 'staff', created_at: '2026-12-04T10:00:00Z',
    updated_at: '2026-12-13T10:00:00Z'
  }
];

const revisions: EmailTemplateRevision[] = [
  {
    id: 'r1', template_id: templates[0].id, revision: 2, subject: 'Your quote for {{project_name}}',
    body: 'Hello {{client_name}},\n\nThe quote for {{project_name}} is attached.\nIt is valid for 30 days.',
    change_note: 'Shorter opening.', status: 'approved', submitted_by: 'staff', submitted_at: '2026-12-09T10:00:00Z',
    approved_by: 'owner', approved_at: '2026-12-10T10:00:00Z', review_note: 'Checked'
  },
  {
    id: 'r0', template_id: templates[0].id, revision: 1, subject: 'Your quote for {{project_name}}',
    body: 'Hello {{client_name}},\n\nPlease find the quote for {{project_name}} attached.',
    change_note: 'First version.', status: 'superseded', submitted_by: 'staff', submitted_at: '2026-12-01T10:00:00Z',
    approved_by: 'owner', approved_at: '2026-12-01T12:00:00Z', review_note: null
  },
  {
    id: 'r3', template_id: templates[0].id, revision: 3, subject: 'Your {{project_name}} quote',
    body: 'Hello {{client_name}},\n\nThe quote for {{project_name}} is attached.\nIt is valid for 30 days.\nReply to accept.',
    change_note: 'Clearer call to action.', status: 'needs_review', submitted_by: 'staff', submitted_at: '2026-12-14T10:00:00Z',
    approved_by: null, approved_at: null, review_note: null
  },
  {
    id: 'r2', template_id: templates[1].id, revision: 1, subject: 'Invoice {{reference}}',
    body: 'Hello {{client_name}}, invoice {{reference}} for {{amount}} is due.',
    change_note: 'First version.', status: 'approved', submitted_by: 'owner', submitted_at: '2026-12-02T10:00:00Z',
    approved_by: 'owner', approved_at: '2026-12-02T12:00:00Z', review_note: null
  }
];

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

test('field reports separate standard, custom and sign-in fields and name missing values', () => {
  const result = report('Hello {{client_name}}', 'Code {{one_time_code}} for {{custom_note}}', { client_name: 'Alex' });
  assert.deepEqual(result.fields, ['client_name', 'custom_note', 'one_time_code']);
  assert.deepEqual(result.custom, ['custom_note']);
  assert.deepEqual(result.protectedFields, ['one_time_code']);
  assert.deepEqual(result.missing, ['custom_note', 'one_time_code']);
  assert.deepEqual(report('No fields', 'Still none'), { fields: [], custom: [], protectedFields: [], missing: [] });
});

test('sample values fill standard fields and leave custom fields visible', () => {
  const values = sampleTemplateValues('payment', '30 Dec 2026');
  assert.equal(values.client_name, 'Alex Reed');
  assert.equal(values.amount, '£1,200');
  assert.equal(values.reference, 'INV-1042');
  assert.equal(values.today, '30 Dec 2026');
  const parts = templatePreviewParts('Hi {{client_name}}, pay {{amount}} or {{custom_note}} by {{ due_date }}.', values);
  assert.equal(parts.map((part) => part.text).join(''), 'Hi Alex Reed, pay £1,200 or {{custom_note}} by {{due_date}}.');
  assert.deepEqual(parts.filter((part) => part.missing).map((part) => part.token), ['custom_note', 'due_date']);
  assert.equal(templatePreviewParts('Hello {{client_name}}', values).map((part) => part.text).join(''), 'Hello Alex Reed');
  assert.equal(templatePreviewParts('Hello {{client_name}}', values).some((part) => part.missing), false);
  assert.deepEqual(templatePreviewParts('', {}), []);
});

test('revision comparison shows subject and line changes without hiding removed lines', () => {
  const approved = { subject: revisions[0].subject, body: revisions[0].body };
  const compare = templateRevisionCompare(approved, { subject: revisions[2].subject, body: revisions[2].body });
  assert.equal(compare.subjectChanged, true);
  assert.equal(compare.changed, true);
  assert.equal(compare.added, 1);
  assert.equal(compare.removed, 0);
  assert.equal(compare.unchanged, 4);
  assert.match(compare.summary, /Subject changed\. 1 line added, 0 lines removed\./);
  assert.deepEqual(compare.lines.filter((line) => line.kind === 'added').map((line) => line.text), ['Reply to accept.']);
  const same = templateRevisionCompare(approved, approved);
  assert.equal(same.changed, false);
  assert.equal(same.summary, 'Subject unchanged. Message unchanged.');
  const removed = templateRevisionCompare(approved, { subject: approved.subject, body: 'Hello {{client_name}},' });
  assert.equal(removed.added, 0);
  assert.equal(removed.removed, 3);
  const first = templateRevisionCompare(null, { subject: revisions[2].subject, body: 'One\nTwo' });
  assert.equal(first.subjectBefore, null);
  assert.equal(first.subjectChanged, true);
  assert.equal(first.added, 2);
  assert.equal(first.lines.every((line) => line.kind === 'added'), true);
  assert.equal(first.summary, 'First version — there is no approved copy yet.');
});

test('revision comparison caps very long bodies and says so', () => {
  const body = Array.from({ length: 320 }, (_, index) => `Line ${index + 1}`).join('\n');
  const compare = templateRevisionCompare({ subject: 'A', body }, { subject: 'A', body: body + '\nLine 321' });
  assert.equal(compare.truncated, true);
  assert.match(compare.summary, /Showing the first 300 lines only\./);
  assert.equal(compare.lines.length <= 600, true);
});

test('next steps state plainly what can send and what waits for the owner', () => {
  const approvedWithPending = templateNextStep(templates[0], revisions);
  assert.equal(approvedWithPending.kind, 'review');
  assert.match(approvedWithPending.label, /Revision 3 waits for owner review/);
  assert.match(approvedWithPending.text, /Version 2 stays in use/);
  const approved = templateNextStep(templates[1], revisions);
  assert.equal(approved.kind, 'approved');
  assert.match(approved.text, /Only approved version 1 can send/);
  const pending = templateNextStep(templates[2], revisions);
  assert.equal(pending.kind, 'pending');
  assert.match(pending.text, /Nothing can send/);
  const rejected = templateNextStep(templates[3], revisions);
  assert.equal(rejected.kind, 'rejected');
  assert.match(rejected.text, /Too long for a first reply/);
});

test('author labels never invent an email address', () => {
  assert.equal(authorLabel('owner', 'owner', { owner: 'owner' }), 'You');
  assert.equal(authorLabel('owner', 'staff', { owner: 'owner' }), 'Studio owner');
  assert.equal(authorLabel('staff', 'owner', { staff: 'staff' }), 'Staff member');
  assert.equal(authorLabel('other', 'owner', {}), 'Studio member');
  assert.equal(authorLabel(null, 'owner', {}), 'Studio member');
});

test('template records filter by use case and wording, ordered by use case then name', () => {
  assert.deepEqual(filterTemplateRecords(templates, revisions, { useCase: 'quote' }).map((row) => row.name),
    ['First quote', 'Quote follow-up']);
  assert.deepEqual(filterTemplateRecords(templates, revisions, { query: 'valid for 30 days' }).map((row) => row.name),
    ['Quote follow-up']);
  assert.deepEqual(filterTemplateRecords(templates, revisions, { query: 'Invoice' }).map((row) => row.name),
    ['Payment reminder']);
  assert.deepEqual(filterTemplateRecords(templates, revisions).map((row) => row.use_case),
    ['enquiry_reply', 'quote', 'quote', 'payment']);
  assert.deepEqual(filterTemplateRecords(templates, revisions, { query: 'no match' }), []);
});

test('template URL state parses safely and round-trips filters, dialogs and anchors', () => {
  assert.equal(parseTemplatePanel('compare'), 'compare');
  assert.equal(parseTemplatePanel('delete'), null);
  assert.equal(parseTemplateUseCase('payment'), 'payment');
  assert.equal(parseTemplateUseCase('nope'), null);
  assert.equal(parseTemplateQuery('  a\u0000b  '), 'a b');
  assert.equal(parseTemplateQuery('x'.repeat(200)).length, 80);
  assert.equal(parseTemplateRevision('3'), 3);
  assert.equal(parseTemplateRevision('0'), null);
  assert.equal(parseTemplateRevision('abc'), null);
  const href = templateHref({
    useCase: 'quote', query: '30 days', template: templates[0].id, revision: 3, panel: 'compare', anchor: 'template-id'
  });
  assert.equal(href, `/templates?use_case=quote&q=30+days&panel=compare&template=${templates[0].id}&revision=3#template-id`);
  assert.equal(templateHref({ useCase: 'payment', query: '' }), '/templates?use_case=payment');
  assert.equal(templateHref({ panel: 'new' }), '/templates?panel=new');
  assert.equal(templateHref({ panel: 'library', libraryGroup: 'Documents', libraryQuery: 'invoice' }),
    '/templates?panel=library&group=Documents&library_q=invoice');
  assert.equal(templateHref({ panel: 'read' }), '/templates');
  assert.equal(templateHref({ panel: 'library', anchor: 'x"><script>' }), '/templates?panel=library#xscript');
});

test('brand library groups entries and counts studio emails, system references and imports', () => {
  const entries = [
    { key: 'invoice', id: '23', title: 'Invoice', group: 'Documents', area: 'Client care', pdf: '23-invoice.pdf' },
    { key: 'welcome', id: '02', title: 'Welcome', group: 'Documents', area: 'Client care', pdf: '02-welcome.pdf' },
    { key: 'invite', id: '28', title: 'Your invitation to Studio Desk', group: 'Account access', area: 'Access', pdf: null },
    { key: 'new_sign_in', id: '37', title: 'New sign-in to Studio Desk', group: 'Security', area: 'Access', pdf: null }
  ];
  const summary = brandLibrarySummary(entries, ['Invoice']);
  assert.deepEqual(summary, {
    total: 4, studioEmails: 2, systemEmails: 2, pdfMasters: 2, imported: 1, missingStudio: 1,
    groups: ['Documents', 'Account access', 'Security']
  });
  const groups = brandLibraryGroups(entries, ['Invoice']);
  assert.deepEqual(groups.map((group) => [group.group, group.items.map((item) => item.title)]), [
    ['Documents', ['Welcome', 'Invoice']],
    ['Account access', ['Your invitation to Studio Desk']],
    ['Security', ['New sign-in to Studio Desk']]
  ]);
  assert.equal(groups[0].items[1].imported, true);
  assert.equal(groups[0].items[1].hasPdf, true);
  assert.equal(groups[2].items[0].isSystem, true);
  assert.equal(groups[2].items[0].hasPdf, false);
  assert.deepEqual(brandLibraryGroups(entries, [], { query: 'invit' }).flatMap((group) => group.items.map((item) => item.key)),
    ['invite']);
  assert.deepEqual(brandLibraryGroups(entries, [], { group: 'Security' })[0].items.map((item) => item.key),
    ['new_sign_in']);
});

test('templates send through the approved queue, reviews stay owner-only and Today shares the preview', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const actions = read('../app/templates/actions.ts');
  assert.match(actions, /studio_queue_template_mail/);
  assert.doesNotMatch(actions, /api\.resend\.com/);
  assert.match(actions, /Only the studio owner can approve or reject templates/);
  assert.match(actions, /note\.trim\(\)\.length < 3/);
  assert.match(actions, /revalidatePath\('\/templates'\)/);
  const page = read('../app/templates/page.tsx');
  assert.match(page, /owner\s*\?\s*db\.from\('studio_outbox'\)/s);
  assert.match(page, /owner \? db\.rpc\('studio_owner_member_list'\) : Promise\.resolve\(null\)/);
  const todayForm = read('../app/template-email-form.tsx');
  assert.match(todayForm, /TemplateMessagePreview/);
  assert.match(todayForm, /queueTemplateEmail/);
  const dialogs = read('../app/templates/dialogs.tsx');
  assert.match(dialogs, /Only the studio owner can approve or reject template revisions/);
  assert.match(dialogs, /The brand library and fill-in pages are for the studio owner/);
});

test('recent sends are filtered per template and keep their order', () => {
  const rows: TemplateSendRow[] = [
    { id: 'a', template_id: templates[0].id, template_version: 2, recipient: 'alex@example.com', subject: 'Quote',
      status: 'sent', delivery_status: 'delivered', sent_at: '2026-12-20T10:00:00Z', approved_at: '2026-12-20T09:59:00Z', failure_reason: null },
    { id: 'b', template_id: templates[1].id, template_version: 1, recipient: 'sam@example.com', subject: 'Invoice',
      status: 'attention', delivery_status: null, sent_at: null, approved_at: '2026-12-21T09:59:00Z', failure_reason: 'Resend refused' },
    { id: 'c', template_id: templates[0].id, template_version: 1, recipient: 'jo@example.com', subject: 'Quote',
      status: 'queued', delivery_status: null, sent_at: null, approved_at: '2026-12-19T09:59:00Z', failure_reason: null }
  ];
  assert.deepEqual(templateSendsFor(templates[0].id, rows).map((row) => row.id), ['a', 'c']);
  assert.deepEqual(templateSendsFor(templates[0].id, rows, 1).map((row) => row.id), ['a']);
  assert.deepEqual(templateSendsFor('missing', rows), []);
});
