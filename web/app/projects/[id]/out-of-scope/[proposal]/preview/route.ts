import { requireMember } from '../../../../../../lib/access';
import { isUuid } from '../../../../../../lib/client-portal';
import { londonToday } from '../../../../../../lib/growth';
import {
  addOutOfScopeDays, normaliseOutOfScopeBillLines, outOfScopeBillLines, OUT_OF_SCOPE_DUE_DAYS
} from '../../../../../../lib/out-of-scope';
import { buildOutOfScopeInvoicePdf } from '../../../../../../lib/out-of-scope-pdf';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

interface ProposalPdfRow {
  id: string; project_id: string; status: string; reason: string; contract_title: string;
  bill_lines: unknown; fee_pence: number | null; invoice_id: string | null; approved_at: string | null;
}

export async function GET(_: Request, { params }: { params: Promise<{ id: string; proposal: string }> }) {
  const { id, proposal } = await params;
  if (!isUuid(id) || !isUuid(proposal)) return new Response(null, { status: 404, headers });
  const { db } = await requireMember();
  const result = await db.from('studio_out_of_scope_proposals')
    .select('id,project_id,status,reason,contract_title,bill_lines,fee_pence,invoice_id,approved_at')
    .eq('id', proposal).eq('project_id', id).maybeSingle();
  if (result.error || !result.data) return new Response(null, { status: 404, headers });
  const row = result.data as ProposalPdfRow;
  const project = await db.from('studio_projects').select('title,client_name').eq('id', id).maybeSingle();
  if (project.error || !project.data) return new Response(null, { status: 404, headers });

  const today = londonToday();
  const draft = row.status !== 'approved';
  const fee = Math.max(0, Math.round(Number(row.fee_pence ?? 0)));
  let reference = 'Draft';
  let issuedOn = today;
  let dueOn = addOutOfScopeDays(today, OUT_OF_SCOPE_DUE_DAYS);
  if (!draft) {
    issuedOn = (row.approved_at ?? new Date().toISOString()).slice(0, 10) || today;
    dueOn = addOutOfScopeDays(issuedOn, OUT_OF_SCOPE_DUE_DAYS);
    const billing = await db.rpc('studio_project_billing_status', { p_project: id });
    const invoice = ((billing.data ?? []) as { invoice_id: string; reference: string | null; due_on: string | null }[])
      .find((entry) => entry.invoice_id === row.invoice_id);
    if (invoice?.reference) reference = invoice.reference;
    if (invoice?.due_on) dueOn = invoice.due_on;
  }
  const lines = normaliseOutOfScopeBillLines(row.bill_lines, fee > 0 ? fee : null);
  const pdf = buildOutOfScopeInvoicePdf({
    reference, draft, projectTitle: String(project.data.title ?? 'Project'),
    clientName: String(project.data.client_name ?? 'Client'), issuedOn, dueOn,
    lines: lines.length ? lines : outOfScopeBillLines(row.contract_title, fee),
    totalPence: fee, reason: row.reason, contractTitle: row.contract_title
  });
  const filename = `out-of-scope-${reference.toLowerCase().replace(/[^a-z0-9-]/g, '-')}.pdf`;
  return new Response(new Uint8Array(pdf), { headers: {
    ...headers, 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${filename}"`
  } });
}
