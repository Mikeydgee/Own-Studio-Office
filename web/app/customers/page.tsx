import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { buildCustomerProfile, type CustomerProject } from '../../lib/customer';
import { getEnquiries } from '../../lib/enquiries';
import type { Followup } from '../../lib/followups';
import { londonToday, type Opportunity } from '../../lib/growth';
import type { StudioQuestion } from '../../lib/questions';
import { Shell } from '../shell';
import { CustomerLookup, CustomerView } from './view';

export const dynamic = 'force-dynamic';

export default async function CustomerPage({ searchParams }: {
  searchParams: Promise<{ name?: string; email?: string }>;
}) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const params = await searchParams;
  const name = String(params.name ?? '').trim().slice(0, 120);
  const email = String(params.email ?? '').trim().toLowerCase().slice(0, 254);
  const today = londonToday();

  if (!name && !email) {
    return <Shell active="customers" owner><CustomerLookup /></Shell>;
  }

  const [projects, questions, followups, leads, enquiries] = await Promise.all([
    db.from('studio_projects')
      .select('id,title,project_type,client_name,status,current_stage,completed_on,updated_at')
      .order('updated_at', { ascending: false }).limit(200),
    db.from('studio_questions')
      .select('id,question,public_question,asker_name,asker_email,source,category,status,answer,answered_at,reply_status,reply_sent_at,created_at,updated_at')
      .order('created_at', { ascending: false }).limit(200),
    db.from('studio_followups')
      .select('id,customer_name,customer_email,reason,detail,due_on,status,source,source_id,last_contact_on,snoozed_until,closed_on,message_status,message_sent_at,created_at,updated_at')
      .order('due_on', { ascending: false }).limit(200),
    db.from('studio_opportunities')
      .select('id,name,channel,stage,value_pence,contact_name,source_note,next_step,next_on,last_contact_on,lesson,outcome_on,campaign_id,source_enquiry_id,created_at,updated_at')
      .order('updated_at', { ascending: false }).limit(200),
    getEnquiries().catch(() => [])
  ]);

  const profile = buildCustomerProfile({
    name,
    email,
    enquiries,
    projects: (projects.data ?? []) as CustomerProject[],
    questions: (questions.data ?? []) as StudioQuestion[],
    followups: (followups.data ?? []) as Followup[],
    leads: (leads.data ?? []) as Opportunity[]
  }, today);

  const unavailable = Boolean(projects.error || questions.error || followups.error || leads.error);

  return <Shell active="customers" owner>
    <CustomerView profile={profile} today={today} unavailable={unavailable} />
  </Shell>;
}
