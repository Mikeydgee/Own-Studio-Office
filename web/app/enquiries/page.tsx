import { Enquiries } from './view';
import { requireMember } from '../../lib/access';
import { linkConfigured } from '../../lib/config';
import { getEnquiries, getEnquiry } from '../../lib/enquiries';
import { isEnquiryId, type Enquiry, type EnquirySummary } from '../../lib/studio';
import { Shell } from '../shell';

export const dynamic = 'force-dynamic';

export default async function EnquiryPage({ searchParams }: { searchParams: Promise<{ enquiry?: string }> }) {
  const { owner } = await requireMember();
  const { enquiry } = await searchParams;
  let rows: EnquirySummary[] = [];
  let selected: Enquiry | null = null;
  let unavailable = false;
  try {
    [rows, selected] = await Promise.all([getEnquiries(), isEnquiryId(enquiry) ? getEnquiry(enquiry) : null]);
  } catch {
    unavailable = true;
  }
  return <Shell active="enquiries" owner={owner}>
    <Enquiries rows={rows} selected={selected} configured={linkConfigured()} unavailable={unavailable} requested={Boolean(enquiry)} />
  </Shell>;
}
