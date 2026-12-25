import Link from 'next/link';
import { requireMember } from '../../../lib/access';
import { modelConfigured } from '../../../lib/config';
import { getEnquiry } from '../../../lib/enquiries';
import { isEnquiryId } from '../../../lib/studio';
import { Shell } from '../../shell';
import { NewProjectForm } from '../views';

export const dynamic = 'force-dynamic';

export default async function NewProject({ searchParams }: { searchParams: Promise<{ enquiry?: string; notice?: string }> }) {
  const { owner } = await requireMember();
  const params = await searchParams;
  let enquiry = null;
  let notice = params.notice;
  if (isEnquiryId(params.enquiry)) {
    try { enquiry = await getEnquiry(params.enquiry); } catch { notice = 'source'; }
    if (!enquiry) notice = 'source';
  }
  return <Shell active="projects" owner={owner}>{params.enquiry != null && !enquiry
    ? <section className="panel work-form"><h1>Source enquiry unavailable<span className="period" aria-hidden="true" /></h1>
      <p role="status">A linked project cannot be created until the enquiry can be verified.</p>
      <Link href="/enquiries" className="text-link">Back to enquiries</Link></section>
    : <NewProjectForm enquiry={enquiry} model={modelConfigured()} notice={notice} />}</Shell>;
}
