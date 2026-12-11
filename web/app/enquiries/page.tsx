import { Enquiries } from './view';
import { requireMember } from '../../lib/access';
import { linkConfigured } from '../../lib/config';
import { getEnquiries, getEnquiry } from '../../lib/enquiries';
import { syncEnquiryLeads } from '../../lib/enquiry-lead-sync';
import { londonToday } from '../../lib/growth';
import type { EnquiryProgress } from '../../lib/enquiry-pipeline';
import { isEnquiryId, type Enquiry, type EnquirySummary } from '../../lib/studio';
import { Shell } from '../shell';

export const dynamic = 'force-dynamic';

export default async function EnquiryPage({ searchParams }: { searchParams: Promise<{ enquiry?: string; notice?: string }> }) {
  const { db, owner } = await requireMember();
  const { enquiry, notice } = await searchParams;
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
  const [pipeline, counts] = ids.length ? await Promise.all([
    db.from('studio_enquiries').select('enquiry_id,status,owner_note,quote_pence,quote_sent_on').in('enquiry_id', ids),
    db.rpc('studio_enquiry_task_counts', { enquiries: ids })
  ]) : [null, null];
  return <Shell active="enquiries" owner={owner}>
    <Enquiries rows={rows} selected={selected} configured={linkConfigured()} unavailable={unavailable} requested={Boolean(enquiry)}
      owner={owner} notice={notice} pipelineError={Boolean(pipeline?.error || counts?.error)}
      progress={Object.fromEntries((pipeline?.data ?? []).map((row: EnquiryProgress) => [row.enquiry_id, row]))}
      counts={Object.fromEntries((counts?.data ?? []).map((row: { enquiry_id: string; task_count: number }) => [row.enquiry_id, row.task_count]))}
      today={londonToday()} />
  </Shell>;
}
