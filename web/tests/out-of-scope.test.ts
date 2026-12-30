import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  addOutOfScopeDays, buildOutOfScopeContract, buildOutOfScopeEmail, cleanOutOfScopeList, cleanOutOfScopeText,
  normaliseOutOfScopeBillLines, outOfScopeBillLines, outOfScopeCovers, outOfScopeMoney, planOutOfScopeRequest,
  suggestOutOfScopeFee, OUT_OF_SCOPE_BODY_MAX, OUT_OF_SCOPE_DEFAULT_FEE_PENCE
} from '../lib/out-of-scope.ts';
import { inboundOutOfScopeCandidate, draftOutOfScopeFromInbound, outOfScopeDraftRow } from '../lib/out-of-scope-intake.ts';
import { buildOutOfScopeInvoicePdf } from '../lib/out-of-scope-pdf.ts';
import { assessClientTaskScope } from '../lib/project-workflow.ts';

const read = (path: string) => readFile(new URL(path, import.meta.url), 'utf8');
const scope = {
  rooms: ['Kitchen', 'Dining Room', 'Lounge'],
  deliverables: ['Layout drawings', 'Lighting plan'],
  exclusions: ['Structural work', 'Planning application'],
  revisionAllowance: 2
};
const feeSchedule = [{ group_key: 'interior_brief', label: 'Brief and design', amount_pence: 360000, due_days: 14 }];

test('an out-of-scope request produces a reason, a separate agreement and a matching bill', () => {
  const plan = planOutOfScopeRequest({
    requestText: 'Please also redesign the master bedroom with new joinery.',
    scope, feeSchedule, projectTitle: 'Maple House', clientName: 'Sam Client',
    issuedOn: '2026-12-30'
  });
  assert.equal(plan.disposition, 'out_of_scope');
  assert.match(plan.reason, /Master Bedroom is not included in the agreed rooms/);
  assert.deepEqual(plan.covers, ['Additional design work for the Master Bedroom']);
  assert.equal(plan.feePence, 120000, '360000 / 3 rooms = 120000 for one extra room');
  assert.equal(plan.suggestedFeePence, 120000);
  assert.match(plan.feeBasis ?? '', /agreed fee of £3,600 across 3 rooms/);
  assert.equal(plan.billLines.length, 1);
  assert.equal(plan.billLines[0].amount_pence, plan.feePence);
  assert.match(plan.billLines[0].description, /Master Bedroom/);
  assert.match(plan.contractTitle, /^Additional works agreement - Maple House$/);
  assert.ok(plan.contractBody.length <= OUT_OF_SCOPE_BODY_MAX);
  for (const clause of ['1. What this agreement covers', '2. Why this work is outside the agreed scope',
    '3. Additional fee and payment', '4. Start of work', '5. Exclusions', '6. Effect on the main appointment',
    '7. Changes, timing and cancellation', '8. Law and jurisdiction']) {
    assert.ok(plan.contractBody.includes(clause), `contract includes ${clause}`);
  }
  assert.match(plan.contractBody, /£1,200/);
  assert.match(plan.contractBody, /due by 6 January 2027/);
  assert.match(plan.contractBody, /laws of England and Wales/);
  assert.match(plan.contractBody, /statutory rights of a Client who is a consumer/);
  assert.match(plan.contractBody, /Structural work/);
  assert.match(plan.contractBody, /only after the Client accepts this agreement in writing/);
  assert.equal(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(plan.contractBody), false);
});

test('in-scope, unclear and revision-exhausted requests are handled honestly', () => {
  const inScope = planOutOfScopeRequest({
    requestText: 'Please update the kitchen layout drawing.', scope, feeSchedule
  });
  assert.equal(inScope.disposition, 'in_scope');
  assert.equal(inScope.feePence, null);
  assert.equal(inScope.contractBody, '');
  assert.deepEqual(inScope.billLines, []);

  const unclear = planOutOfScopeRequest({ requestText: 'Can you also do the hallway?', scope: null });
  assert.equal(unclear.disposition, 'unclear');
  assert.match(unclear.reason, /No agreed scope is recorded/);
  assert.equal(unclear.feePence, null);

  const revised = planOutOfScopeRequest({
    requestText: 'Can we do another revision of the layout?', scope, revisionsUsed: 2, feeSchedule
  });
  assert.equal(revised.disposition, 'out_of_scope');
  assert.match(revised.reason, /agreed fee includes 2 revision rounds, and 2 have been used/);
  assert.equal(revised.covers.length, 1);
  assert.match(revised.covers[0], /^Additional work requested: Can we do another revision/);
  assert.ok(revised.contractBody.includes(revised.covers[0]));

  const excluded = planOutOfScopeRequest({
    requestText: 'Please handle the planning application for us.', scope, feeSchedule
  });
  assert.equal(excluded.disposition, 'out_of_scope');
  assert.match(excluded.reason, /listed as excluded/);
});

test('the suggested fee follows the agreed fees, then studio rates, then the labelled default', () => {
  assert.equal(suggestOutOfScopeFee({
    feeSchedule: [{ amount_pence: 200000 }], scope: { ...scope, rooms: ['A', 'B', 'C'] }, extraCount: 1
  }).pence, 70000, '200000 / 3 = 66666.67 rounded up to the nearest £50');
  assert.equal(suggestOutOfScopeFee({
    feeSchedule: [{ amount_pence: 360000 }], scope, extraCount: 2
  }).pence, 240000);

  const rate = suggestOutOfScopeFee({
    policy: { rateLines: [{ code: 'EXTRA', label: 'Additional room design', method: 'fixed', pricePence: 95000 }] },
    scope, covers: ['Additional design work for the Master Bedroom'], extraCount: 1
  });
  assert.equal(rate.pence, 95000);
  assert.match(rate.basis, /Additional room design/);

  const hourly = suggestOutOfScopeFee({
    policy: { rateLines: [{ label: 'Extra design time', method: 'minutes', hourlyRatePence: 85000 }] },
    scope, extraCount: 1
  });
  assert.equal(hourly.pence, 85000);
  assert.match(hourly.basis, /per hour, one hour minimum/);

  const minimum = suggestOutOfScopeFee({ policy: { minimumFeePence: 45000 }, scope, extraCount: 1 });
  assert.equal(minimum.pence, 45000);
  assert.match(minimum.basis, /studio minimum fee/);

  const fallback = suggestOutOfScopeFee({ scope, extraCount: 1 });
  assert.equal(fallback.pence, OUT_OF_SCOPE_DEFAULT_FEE_PENCE);
  assert.match(fallback.basis, /Default suggestion/);
  assert.match(fallback.basis, /check this before sending/);
});

test('bill lines, list cleaning, money and dates stay within the database limits', () => {
  const lines = outOfScopeBillLines('  Additional fee - Master Bedroom  ', 120050);
  assert.deepEqual(lines, [{ description: 'Additional fee - Master Bedroom', amount_pence: 120050 }]);
  assert.equal(normaliseOutOfScopeBillLines(lines, 120050).length, 1);
  assert.deepEqual(normaliseOutOfScopeBillLines(lines, 99999), [], 'a bill that does not sum to the fee is rejected');
  assert.deepEqual(normaliseOutOfScopeBillLines([{ description: '', amount_pence: 5 }], 5), []);
  assert.deepEqual(normaliseOutOfScopeBillLines([{ description: 'Fee', amount_pence: 0 }], 0), []);
  assert.equal(normaliseOutOfScopeBillLines('not-an-array', 5000).length, 0);
  assert.equal(outOfScopeBillLines('Fee', 0).length, 0);

  assert.equal(outOfScopeMoney(120000), '£1,200');
  assert.equal(outOfScopeMoney(120050), '£1,200.50');
  assert.equal(outOfScopeMoney(0), '£0');
  assert.equal(addOutOfScopeDays('2026-12-30', 7), '2027-01-06');
  assert.equal(addOutOfScopeDays('2026-02-25', 7), '2026-03-04');

  assert.deepEqual(cleanOutOfScopeList([' Kitchen ', 'kitchen', '', 'Utility']), ['Kitchen', 'Utility']);
  assert.equal(cleanOutOfScopeList(Array.from({ length: 40 }, (_, index) => `Room ${index}`)).length, 24);
  assert.equal(cleanOutOfScopeText('a\u0007b\r\nc', 50), 'a b\nc');
  assert.equal(cleanOutOfScopeText('x'.repeat(2000), 1200).length, 1200);
  assert.deepEqual(outOfScopeCovers(['Loft'], ['structural work']),
    ['Additional design work for the Loft', 'Additional service: structural work']);

  const contract = buildOutOfScopeContract({
    projectTitle: 'A very long project title '.repeat(10), clientName: 'Client', requestText: 'Extra room',
    reason: 'Not in scope.', covers: [], exclusions: [], feePence: 25000, issuedOn: '2026-12-30', dueOn: '2027-01-06'
  });
  assert.ok(contract.title.length <= 160);
  assert.ok(contract.body.length <= OUT_OF_SCOPE_BODY_MAX);
  assert.match(contract.body, /Additional work described in the Client's request/);
  assert.match(contract.body, /any work outside the items listed in clause 1/);
});

test('out-of-scope email fits the queue limit and names the agreement and invoice', () => {
  const contract = buildOutOfScopeContract({
    projectTitle: 'Maple House', clientName: 'Sam Client', requestText: 'Also the master bedroom',
    reason: 'Master Bedroom is not included in the agreed rooms (Kitchen, Dining Room, Lounge).',
    covers: ['Additional design work for the Master Bedroom'], exclusions: ['Structural work'],
    feePence: 120000, issuedOn: '2026-12-30', dueOn: '2027-01-06'
  });
  const email = buildOutOfScopeEmail({
    clientName: 'Sam Client', projectTitle: 'Maple House', requestText: 'Also the master bedroom',
    reason: 'Master Bedroom is not included in the agreed rooms.', contractTitle: contract.title,
    contractBody: contract.body, feePence: 120000, invoiceReference: 'VAR-00001', dueOn: '2027-01-06',
    projectUrl: 'https://own-studio-desk.vercel.app/client/projects/p1'
  });
  assert.ok(email.subject.length <= 160);
  assert.match(email.subject, /Additional works agreement and invoice - Maple House/);
  assert.ok(email.body.length <= 8000);
  assert.match(email.body, /VAR-00001/);
  assert.match(email.body, /£1,200/);
  assert.match(email.body, /due by 6 January 2027/);
  assert.match(email.body, /accept the separate agreement in writing/);
  assert.match(email.body, /\/client\/projects\/p1/);
  assert.ok(email.body.includes(contract.title));

  const huge = buildOutOfScopeEmail({
    clientName: 'Sam', projectTitle: 'Big', requestText: 'x'.repeat(1200), reason: 'y'.repeat(1000),
    contractTitle: 'Agreement', contractBody: 'z'.repeat(6000), feePence: 50000, invoiceReference: 'VAR-00002',
    dueOn: '2027-01-06', projectUrl: 'https://example.test/p'
  });
  assert.ok(huge.body.length <= 8000, `email length ${huge.body.length}`);
});

test('inbound emails are filtered and a matching client email drafts the agreement once', async () => {
  assert.equal(inboundOutOfScopeCandidate({ sender: 'not-an-email', text: 'Please redesign the bedroom' }), null);
  assert.equal(inboundOutOfScopeCandidate({
    sender: 'client@example.com', subject: 'Automatic reply: Out of office', text: 'Please redesign the bedroom now'
  }), null);
  assert.equal(inboundOutOfScopeCandidate({
    sender: 'client@example.com', subject: 'Re: kitchen', headers: { 'auto-submitted': 'auto-replied' },
    text: 'Please redesign the master bedroom now'
  }), null);
  assert.equal(inboundOutOfScopeCandidate({ sender: 'client@example.com', text: 'Thanks!' }), null);
  const candidate = inboundOutOfScopeCandidate({
    sender: ' Client@Example.com ', subject: 'One more room', text: '  Please also redesign the master bedroom with new joinery.  '
  });
  assert.deepEqual(candidate, {
    sender: 'client@example.com',
    requestText: 'Please also redesign the master bedroom with new joinery.'
  });

  const tables: Record<string, any[]> = {
    studio_client_memberships: [{ project_id: 'p1', email: 'client@example.com', granted_at: '2026-12-01', expires_at: '2099-01-01T00:00:00.000Z', revoked_at: null }],
    studio_projects: [{ id: 'p1', title: 'Maple House', client_name: 'Sam Client' }],
    studio_contract_revisions: [{
      project_id: 'p1', status: 'agreed', version: 1,
      scope_rooms: scope.rooms, scope_deliverables: scope.deliverables, scope_exclusions: scope.exclusions,
      revision_allowance: scope.revisionAllowance, fee_schedule: feeSchedule
    }],
    studio_service_policy: [],
    studio_rate_line: [],
    studio_out_of_scope_proposals: [],
    studio_project_activity: []
  };
  const inserted: any[] = [];
  const fake = {
    from(table: string) {
      const filters: Array<(row: any) => boolean> = [];
      let mode = 'select';
      let single = false;
      let pending: any = null;
      const builder: any = {
        select() { return builder; },
        insert(row: any) { pending = row; mode = 'insert'; return builder; },
        eq(column: string, value: any) { filters.push((row) => row[column] === value); return builder; },
        is(column: string, value: any) { filters.push((row) => (row[column] ?? null) === value); return builder; },
        gt(column: string, value: any) { filters.push((row) => row[column] != null && row[column] > value); return builder; },
        lte(column: string, value: any) { filters.push((row) => row[column] != null && row[column] <= value); return builder; },
        or() { return builder; },
        order() { return builder; },
        limit() { return builder; },
        maybeSingle() { single = true; return resolve(); },
        then(onFulfilled: any, onRejected: any) { return resolve().then(onFulfilled, onRejected); }
      };
      const resolve = async () => {
        if (mode === 'insert') {
          if (table === 'studio_out_of_scope_proposals') {
            const duplicate = tables[table].some((row) => row.source === pending.source && row.source_ref === pending.source_ref);
            if (duplicate) return { data: null, error: { code: '23505', message: 'duplicate' } };
            const row = { id: `proposal-${tables[table].length + 1}`, ...pending };
            inserted.push(row);
            tables[table].push(row);
            return { data: { id: row.id }, error: null };
          }
          tables[table].push(pending);
          return { data: pending, error: null };
        }
        const rows = (tables[table] ?? []).filter((row) => filters.every((filter) => filter(row)));
        return { data: single ? rows[0] ?? null : rows, error: null };
      };
      return builder;
    }
  };
  const first = await draftOutOfScopeFromInbound(fake, {
    sender: 'client@example.com', subject: 'One more room',
    text: 'Please also redesign the master bedroom with new joinery.',
    sourceEvent: 'resend:email-1', today: '2026-12-30'
  });
  assert.equal(first.status, 'drafted');
  assert.equal(first.projectId, 'p1');
  assert.equal(inserted.length, 1);
  assert.equal(inserted[0].source, 'email');
  assert.equal(inserted[0].sender_email, 'client@example.com');
  assert.equal(inserted[0].fee_pence, 120000);
  assert.match(inserted[0].reason, /Master Bedroom/);
  assert.ok(inserted[0].bill_lines[0].amount_pence === inserted[0].fee_pence);
  assert.ok(inserted[0].contract_body.includes('ADDITIONAL WORKS AGREEMENT'));
  assert.equal(tables.studio_project_activity.length, 1);
  assert.match(tables.studio_project_activity[0].text, /draft additional-works agreement/);

  const replay = await draftOutOfScopeFromInbound(fake, {
    sender: 'client@example.com', subject: 'One more room',
    text: 'Please also redesign the master bedroom with new joinery.',
    sourceEvent: 'resend:email-1', today: '2026-12-30'
  });
  assert.equal(replay.status, 'exists');
  assert.equal(inserted.length, 1);

  const inScope = await draftOutOfScopeFromInbound(fake, {
    sender: 'client@example.com', subject: 'Kitchen', text: 'Please update the kitchen layout drawing.',
    sourceEvent: 'resend:email-2', today: '2026-12-30'
  });
  assert.equal(inScope.status, 'skipped');
  const stranger = await draftOutOfScopeFromInbound(fake, {
    sender: 'stranger@example.com', subject: 'Hello', text: 'Please redesign the master bedroom.',
    sourceEvent: 'resend:email-3', today: '2026-12-30'
  });
  assert.equal(stranger.status, 'skipped');

  const plan = planOutOfScopeRequest({
    requestText: 'Please also redesign the master bedroom.', scope, feeSchedule, projectTitle: 'Maple House',
    clientName: 'Sam Client', issuedOn: '2026-12-30'
  });
  const row = outOfScopeDraftRow({
    projectId: 'p1', source: 'client', sourceRef: 'variation-1', requestText: 'Please also redesign the master bedroom.',
    plan, today: '2026-12-30'
  });
  assert.equal(row.status, 'draft');
  assert.equal(row.suggested_fee_pence, plan.feePence);
  assert.equal(row.fee_basis, plan.feeBasis);
});

test('the draft bill and approved invoice render as an inline PDF', () => {
  const draft = buildOutOfScopeInvoicePdf({
    reference: 'Draft', draft: true, projectTitle: 'Maple House', clientName: 'Sam Client',
    issuedOn: '2026-12-30', dueOn: '2027-01-06',
    lines: [{ description: 'Additional fee - Additional design work for the Master Bedroom', amount_pence: 120000 }],
    totalPence: 120000, reason: 'Master Bedroom is not included in the agreed rooms.', contractTitle: 'Additional works agreement - Maple House'
  });
  const draftText = Buffer.from(draft).toString('latin1');
  assert.match(draftText, /^%PDF-1\.4/);
  assert.ok(draftText.includes('Draft bill'));
  assert.ok(draftText.includes('DRAFT - not yet issued'));
  assert.ok(draftText.includes('Total additional fee'));
  assert.ok(draftText.includes('\\2431,200'), 'amount is shown as pounds in the PDF text');
  assert.ok(draftText.includes('Not yet issued'));
  assert.match(draftText, /\/Count 1\b/);
  assert.match(draftText, /startxref\n\d+\n%%EOF\n$/);

  const invoice = buildOutOfScopeInvoicePdf({
    reference: 'VAR-00001', draft: false, projectTitle: 'Maple House', clientName: 'Sam Client',
    issuedOn: '2026-12-30', dueOn: '2027-01-06',
    lines: [{ description: 'Additional fee', amount_pence: 120050 }],
    totalPence: 120050, reason: 'Not in scope.', contractTitle: 'Additional works agreement - Maple House'
  });
  const invoiceText = Buffer.from(invoice).toString('latin1');
  assert.ok(invoiceText.includes('(Invoice)'));
  assert.ok(invoiceText.includes('VAR-00001'));
  assert.ok(invoiceText.includes('\\2431,200.50'));
  assert.equal(invoiceText.includes('DRAFT - not yet issued'), false);

  const long = buildOutOfScopeInvoicePdf({
    reference: 'Draft', draft: true, projectTitle: 'Long project', clientName: 'Client',
    issuedOn: '2026-12-30', dueOn: '2027-01-06',
    lines: Array.from({ length: 40 }, (_, index) => ({ description: `Extra item ${index} with a long description that wraps across more than one line on the bill`, amount_pence: 5000 })),
    totalPence: 200000, reason: 'Not in scope.', contractTitle: 'Agreement'
  });
  assert.match(Buffer.from(long).toString('latin1'), /\/Count [2-9]\d*/);
});

test('the owner workflow, preview route, inbound hook and client page are wired', async () => {
  const [page, actions, preview, inbound, clientPage] = await Promise.all([
    read('../app/projects/[id]/workflow/page.tsx'),
    read('../app/projects/[id]/workflow/actions.ts'),
    read('../app/projects/[id]/out-of-scope/[proposal]/preview/route.ts'),
    read('../app/api/mail/inbound/route.ts'),
    read('../app/client/projects/[id]/page.tsx')
  ]);
  for (const field of ['name="fee"', 'name="bill_description"', 'name="contract_title"', 'name="contract_body"',
    'name="covers"', 'name="exclusions"', 'name="reason"']) {
    assert.ok(page.includes(field), `draft form includes ${field}`);
  }
  assert.match(page, /<iframe title=\{`Draft bill preview for/);
  assert.match(page, /src=\{`\/projects\/\$\{id\}\/out-of-scope\/\$\{proposal\.id\}\/preview`\}/);
  assert.match(page, /Approve and send in one click/);
  assert.match(page, /action=\{approveOutOfScope\}/);
  assert.match(page, /action=\{saveOutOfScope\}/);
  assert.match(page, /action=\{draftOutOfScopeManual\}/);
  assert.match(page, /action=\{draftOutOfScopeFromClientRequest\}/);
  assert.match(page, /Only a studio owner can approve and send/);
  assert.match(page, /href=\{`\/finance\?project=\$\{id\}#income-\$\{invoice\.invoice_id\}`\}/);

  for (const action of ['draftOutOfScopeFromClientRequest', 'draftOutOfScopeManual', 'saveOutOfScope', 'approveOutOfScope']) {
    assert.match(actions, new RegExp(`export async function ${action}\\(`));
  }
  assert.match(actions, /if \(!owner\) redirect\(page\(project, 'out-of-scope-owner'\)\)/);
  assert.match(actions, /studio_project_out_of_scope_approve/);
  assert.match(actions, /p_sender_email: null/);
  assert.equal(actions.includes('p_source_email'), false);

  assert.match(preview, /requireMember\(\)/);
  assert.match(preview, /'Content-Type': 'application\/pdf'/);
  assert.match(preview, /'Content-Disposition': `inline; filename="\$\{filename\}"`/);
  assert.match(preview, /'Cache-Control': 'private, no-store'/);
  assert.match(preview, /studio_project_billing_status/);
  assert.match(preview, /\.eq\('id', proposal\)\.eq\('project_id', id\)/);

  assert.match(inbound, /draftOutOfScopeFromInbound\(db, \{ sender, subject, text: plain, sourceEvent, headers \}\)/);

  assert.match(clientPage, /studio_client_out_of_scope_contracts/);
  assert.match(clientPage, /id="client-out-of-scope"/);
  assert.match(clientPage, /href="#client-invoices"/);
  assert.match(clientPage, /Additional works agreements are temporarily unavailable/);
  const clientViewer = await read('../lib/client-viewer.ts');
  assert.match(clientViewer, /export interface ClientOutOfScopeContract/);
});

test('assessClientTaskScope agrees with the out-of-scope plan on the same request', () => {
  const requestText = 'Please also redesign the master bedroom with new joinery.';
  const result = assessClientTaskScope({ requestText }, scope);
  const plan = planOutOfScopeRequest({ requestText, scope, feeSchedule });
  assert.equal(plan.disposition, result.disposition);
  assert.equal(plan.reason, result.reason);
  assert.deepEqual(plan.extraRooms, result.extraRooms);
  assert.deepEqual(plan.extraDeliverables, result.extraDeliverables);
});
