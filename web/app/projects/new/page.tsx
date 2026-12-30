import Link from 'next/link';
import { requireMember } from '../../../lib/access';
import { modelConfigured } from '../../../lib/config';
import { getEnquiry } from '../../../lib/enquiries';
import { isEnquiryId } from '../../../lib/studio';
import { parseTaskFacts, taskProjectPrefill } from '../../../lib/task-project-facts';
import { Shell } from '../../shell';
import { NewProjectForm } from '../views';

export const dynamic = 'force-dynamic';
export default async function NewProject({ searchParams }: { searchParams: Promise<{ enquiry?: string; task?: string; notice?: string }> }) {
  const { db, owner } = await requireMember();
  const params = await searchParams;
  let enquiry = null;
  let notice = params.notice;
  let task: { id: string; title: string; prefill: ReturnType<typeof taskProjectPrefill> } | null = null;
  if (params.task !== undefined) {
    if (isEnquiryId(params.task)) {
      const { data } = await db.from('studio_tasks').select('id,title,detail,confirmed_facts')
        .eq('id', params.task).maybeSingle();
      if (data && typeof data.title === 'string' && typeof data.detail === 'string') {
        const facts = parseTaskFacts(data.confirmed_facts);
        task = {
          id: String(data.id), title: data.title,
          prefill: taskProjectPrefill({ id: String(data.id), title: data.title, detail: data.detail }, facts)
        };
      }
    }
    if (!task) notice = 'task-missing';
  } else if (isEnquiryId(params.enquiry)) {
    try { enquiry = await getEnquiry(params.enquiry); } catch { notice = 'source'; }
    if (!enquiry) notice = 'source';
  }
  return <Shell active="projects" owner={owner}>{params.enquiry != null && !enquiry && params.task === undefined
    ? <section className="panel work-form"><h1>Source enquiry unavailable<span className="period" aria-hidden="true" /></h1>
      <p role="status">A linked project cannot be created until the enquiry can be verified.</p>
      <Link href="/enquiries" className="text-link">Back to enquiries</Link></section>
    : <NewProjectForm enquiry={enquiry} model={modelConfigured()} notice={notice} task={task} />}</Shell>;
}
