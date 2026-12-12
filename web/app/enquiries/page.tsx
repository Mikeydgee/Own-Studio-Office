import { Enquiries } from './view';
import { requireMember } from '../../lib/access';
import { outboundConfigured, outboundProblem } from '../../lib/config';
import { enquiryFeedConfigured, getEnquiries, getEnquiry } from '../../lib/enquiries';
import { syncEnquiryLeads } from '../../lib/enquiry-lead-sync';
import { londonToday } from '../../lib/growth';
import type { EnquiryProgress } from '../../lib/enquiry-pipeline';
import type { QuoteDocumentRecord } from '../../lib/quote-document';
import { isEnquiryId, type Enquiry, type EnquirySummary } from '../../lib/studio';
import { Shell } from '../shell';

export const dynamic = 'force-dynamic';

export default async function EnquiryPage({ searchParams }: { searchParams: Promise<{ enquiry?: string; notice?: string; mail?: string }> }) {
  const { db, owner } = await requireMember();
  const { enquiry, notice, mail } = await searchParams;
  await syncEnquiryLeads();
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
  return <Shell active="enquiries" owner={owner}>
    <Enquiries rows={rows} selected={selected} configured={enquiryFeedConfigured()} unavailable={unavailable} requested={Boolean(enquiry)}
      owner={owner} notice={notice} pipelineError={Boolean(pipeline?.error || counts?.error)}
      progress={Object.fromEntries((pipeline?.data ?? []).map((row: EnquiryProgress) => [row.enquiry_id, row]))}
      counts={Object.fromEntries((counts?.data ?? []).map((row: { enquiry_id: string; task_count: number }) => [row.enquiry_id, row.task_count]))}
      documents={documentsWithReasons} outbound={outboundConfigured()} outboundIssue={outboundProblem() ?? undefined}
      mailNotice={mail} today={londonToday()} />
  </Shell>;
}
