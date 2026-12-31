import { Enquiries } from './view';
import { requireMember } from '../../lib/access';
import { outboundConfigured, outboundProblem } from '../../lib/config';
import { enquiryFeedConfigured, getEnquiries, getEnquiry } from '../../lib/enquiries';
import { londonToday } from '../../lib/growth';
import type { EnquiryProgress } from '../../lib/enquiry-pipeline';
import type { QuoteDocumentRecord } from '../../lib/quote-document';
import { isEnquiryId, type Enquiry, type EnquirySummary } from '../../lib/studio';
import { featureVisible } from '../../lib/rollout/flags';
import { Shell } from '../shell';

export const dynamic = 'force-dynamic';

export default async function EnquiryPage({ searchParams }: { searchParams: Promise<{ enquiry?: string; notice?: string; mail?: string }> }) {
  const member = await requireMember();
  const { db, owner, uid, aal } = member;
  const actor = { uid, role: owner ? 'owner' as const : 'staff' as const, owner, enabled: true, aal: aal ?? null };
  const flags = { F03: featureVisible('F03', actor), F09: featureVisible('F09', actor), F12: featureVisible('F12', actor) };
  const { enquiry, notice, mail } = await searchParams;
  let rows: EnquirySummary[] = [];
  let selected: Enquiry | null = null;
  let unavailable = false;
  try {
    [rows, selected] = await Promise.all([getEnquiries(), isEnquiryId(enquiry) ? getEnquiry(enquiry) : null]);
  } catch {
    unavailable = true;
  }
  const ids = [...new Set([...rows.map((row) => row.id), ...(selected ? [selected.id] : [])])];
  const [pipeline, counts, documents] = ids.length ? await Promise.all([
    db.from('studio_enquiries').select('enquiry_id,status,owner_note,quote_pence,quote_sent_on').in('enquiry_id', ids),
    db.rpc('studio_enquiry_task_counts', { enquiries: ids }),
    selected ? db.from('studio_quote_documents')
      .select('id,enquiry_id,version,total_pence,sent_on,valid_until,status,created_at')
      .eq('enquiry_id', selected.id).order('version', { ascending: false }).limit(20) : null
  ]) : [null, null, null];
  const quoteDocuments = (documents?.data ?? []) as QuoteDocumentRecord[];
  const mailRows = quoteDocuments.length
    ? await db.from('studio_outbox').select('id,quote_document_id,failure_reason,status,delivery_status,delivery_event_at')
      .in('quote_document_id', quoteDocuments.map((document) => document.id))
    : null;
  const documentsWithReasons = quoteDocuments.map((document) => {
    const row = (mailRows?.data ?? []).find((item: {
      quote_document_id: string; id: string; failure_reason: string | null; status: string;
      delivery_status: string | null; delivery_event_at: string | null;
    }) => item.quote_document_id === document.id);
    return {
      ...document,
      failure_reason: row?.failure_reason ?? null,
      mail_id: row?.id ?? null,
      mail_status: row?.status ?? null,
      delivery_status: row?.delivery_status ?? null,
      delivery_event_at: row?.delivery_event_at ?? null
    };
  });
  const obligationsResult = ids.length
    ? await db.from('studio_response_obligation').select('*').in('enquiry_id', ids)
    : { data: [] as Record<string, unknown>[] };
  const obligations = Object.fromEntries((obligationsResult.data ?? []).map((row: Record<string, unknown>) => [String(row.enquiry_id), row]));
  const qualificationResult = selected
    ? await db.from('studio_qualification').select('*').eq('enquiry_id', selected.id).order('updated_at', { ascending: false }).limit(1).maybeSingle()
    : { data: null };
  const proposalResult = selected
    ? await db.from('studio_proposal_basis').select('*').eq('enquiry_id', selected.id).order('created_at', { ascending: false }).limit(5)
    : { data: [] as Record<string, unknown>[] };
  let briefRow: Record<string, unknown> | null = null;
  if (selected) {
    const { data: consultations } = await db.from('studio_consultation').select('id').eq('enquiry_id', selected.id);
    const consultationIds = (consultations ?? []).map((row: { id: string }) => row.id);
    if (consultationIds.length) {
      const { data } = await db.from('studio_brief_revision').select('*').in('consultation_id', consultationIds)
        .order('created_at', { ascending: false }).limit(1).maybeSingle();
      briefRow = (data as Record<string, unknown> | null) ?? null;
    }
  }
  return <Shell active="enquiries" owner={owner}>
    <Enquiries rows={rows} selected={selected} configured={enquiryFeedConfigured()} unavailable={unavailable} requested={Boolean(enquiry)}
      owner={owner} notice={notice} pipelineError={Boolean(pipeline?.error || counts?.error)}
      progress={Object.fromEntries((pipeline?.data ?? []).map((row: EnquiryProgress) => [row.enquiry_id, row]))}
      counts={Object.fromEntries((counts?.data ?? []).map((row: { enquiry_id: string; task_count: number }) => [row.enquiry_id, row.task_count]))}
      documents={documentsWithReasons} outbound={outboundConfigured()} outboundIssue={outboundProblem() ?? undefined}
      mailNotice={mail} today={londonToday()} obligations={obligations} qualification={qualificationResult.data ?? null}
      proposalBases={(proposalResult.data ?? []) as Record<string, unknown>[]} brief={briefRow} flags={flags} />
  </Shell>;
}
