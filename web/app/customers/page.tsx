import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { buildCustomerProfile, type CustomerEmail, type CustomerProject } from '../../lib/customer';
import { getEnquiries } from '../../lib/enquiries';
import type { Followup } from '../../lib/followups';
import { londonToday, type Opportunity } from '../../lib/growth';
import type { StudioQuestion } from '../../lib/questions';
import { Shell } from '../shell';
import { CustomerDirectory } from './directory';
import { SavedClients } from './saved-clients';
import { readClientDirectory } from './directory-data';
import { CustomerView, LookupForm } from './view';

export const dynamic = 'force-dynamic';

export default async function CustomerPage({ searchParams }: {
  searchParams: Promise<{ name?: string; email?: string; notice?: string }>;
}) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const params = await searchParams;
  const name = String(params.name ?? '').trim().slice(0, 120);
  const email = String(params.email ?? '').trim().toLowerCase().slice(0, 254);
  const today = londonToday();

  if (!name && !email) {
    const [directory, savedClients] = await Promise.all([
      readClientDirectory(db),
      db.from('studio_clients').select('id,display_name,company')
        .order('created_at', { ascending: false }).order('id', { ascending: true }).limit(25)
    ]);
    return <Shell active="customers" owner>
      <header className="page-heading customer-head">
        <div><p className="eyebrow">Studio records</p><h1>Clients<span className="period">.</span></h1>
          <p>Browse clients recorded on projects, or look up a specific contact.</p>
        </div>
      </header>
      {savedClients.data ? <SavedClients rows={savedClients.data} />
        : process.env.STUDIO_ROBIN_INTAKE_ENABLED === 'true' && <p role="alert" className="notice">Saved clients could not be checked.</p>}
      <CustomerDirectory initial={directory} />
      <section className="panel customer-lookup">
        <div className="project-card-body">
          <details>
            <summary>Exact name or email lookup</summary>
            <p className="customer-hint">Use this to find contact history, including contacts without a project.</p>
            <LookupForm />
          </details>
        </div>
      </section>
    </Shell>;
  }

  const [projects, questions, followups, leads, enquiries, outbox, inbound] = await Promise.all([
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
    getEnquiries().catch(() => []),
    db.from('studio_outbox')
      .select('id,recipient,subject,body,status,failure_reason,delivery_status,approved_at,task_id')
      .order('approved_at', { ascending: false }).limit(200),
    db.from('studio_tasks')
      .select('id,title,detail,status,source_email,inbound_message_id,inbound_references,created_at,source_event')
      .like('source_event', 'resend:%').not('source_email', 'is', null)
      .order('created_at', { ascending: false }).limit(200)
  ]);

  const emails: CustomerEmail[] = [
    ...((outbox.data ?? []) as {
      id: string; recipient: string; subject: string; body: string; status: string;
      failure_reason: string | null; delivery_status: string | null; approved_at: string; task_id: string | null;
    }[]).map((row) => ({
      id: row.id, direction: 'out' as const, email: row.recipient, subject: row.subject,
      body: row.body, at: row.approved_at, status: row.status, failure_reason: row.failure_reason,
      delivery_status: row.delivery_status, task_id: row.task_id
    })),
    ...((inbound.data ?? []) as {
      id: string; title: string; detail: string; status: string; source_email: string;
      inbound_message_id: string | null; inbound_references: string | null; created_at: string;
    }[]).map((row) => ({
      id: row.id, direction: 'in' as const, email: row.source_email, subject: row.title,
      body: row.detail, at: row.created_at, status: row.status, task_id: row.id,
      message_id: row.inbound_message_id, references: row.inbound_references
    }))
  ];

  const profile = buildCustomerProfile({
    name,
    email,
    enquiries,
    projects: (projects.data ?? []) as CustomerProject[],
    questions: (questions.data ?? []) as StudioQuestion[],
    followups: (followups.data ?? []) as Followup[],
    leads: (leads.data ?? []) as Opportunity[],
    emails
  }, today);

  const unavailable = Boolean(projects.error || questions.error || followups.error || leads.error
    || outbox.error || inbound.error);

  return <Shell active="customers" owner>
    <CustomerView profile={profile} today={today} unavailable={unavailable} emailNotice={params.notice} />
  </Shell>;
}
