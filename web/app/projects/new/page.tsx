import { requireMember } from '../../../lib/access';
import { modelConfigured } from '../../../lib/config';
import { getEnquiry } from '../../../lib/enquiries';
import { isEnquiryId } from '../../../lib/studio';
import { Shell } from '../../shell';
import { NewProjectForm } from '../new-project-form';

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
  return <Shell active="projects" owner={owner}><NewProjectForm enquiry={enquiry} model={modelConfigured()} notice={notice} /></Shell>;
}
