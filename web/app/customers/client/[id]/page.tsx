import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { requireMember } from '../../../../lib/access';
import { robinClientEmailChangeFlag } from '../../../../lib/robin-client-email-change';
import { isEnquiryId } from '../../../../lib/studio';
import { Shell } from '../../../shell';
import { ContactDetails } from './contact-details';

export const dynamic = 'force-dynamic';

export default async function SavedClientPage({ params }: { params: Promise<{ id: string }> }) {
  const { db, owner } = await requireMember();
  if (!owner) notFound();
  const { id } = await params;
  if (!isEnquiryId(id)) notFound();
  const session = await db.rpc('studio_auth_session_active');
  if (session.error || session.data !== true) notFound();

  const [details, projects] = await Promise.all([
    db.from('studio_clients').select('id,display_name,company,email,phone,contact_preference,private_notes,contact_version')
      .eq('id', id).maybeSingle(),
    db.from('studio_projects').select('id,title,project_type').eq('intake_client_id', id)
      .order('updated_at', { ascending: false }).order('id', { ascending: true }).limit(50)
  ]);
  // During a rolling deployment, keep pre-migration records and linked projects readable.
  const client = details.error
    ? await db.from('studio_clients').select('id,display_name,company,email').eq('id', id).maybeSingle()
    : details;
  if (client.error) return <Shell active="customers" owner>
    <Link className="text-link" href="/customers">Back to Clients</Link>
    <p role="alert" className="notice">This client record could not be loaded. Refresh to try again.</p>
  </Shell>;
  if (!client.data) notFound();
  return <Shell active="customers" owner>
    <header className="page-heading customer-head">
      <div>
        <Link href="/customers" className="text-link customer-back"><ArrowLeft size={14} aria-hidden /> Back to Clients</Link>
        <p className="eyebrow">Studio-only client record</p>
        <h1 style={{ overflowWrap: 'anywhere' }}>{client.data.display_name}<span className="period" aria-hidden="true" /></h1>
        {client.data.company && <p>{client.data.company}</p>}
      </div>
    </header>
    <ContactDetails key={id} id={id} email={client.data.email}
      contact={details.data && Number.isSafeInteger(details.data.contact_version) ? details.data : null}
      emailReview={robinClientEmailChangeFlag(process.env.STUDIO_ROBIN_CLIENT_EMAIL_CHANGE_ENABLED)} />
    <section className="panel customer-lookup" aria-labelledby="saved-client-projects">
      <div className="panel-heading"><h2 id="saved-client-projects">Linked projects</h2></div>
      <div className="project-card-body">
        {projects.error ? <p className="notice" role="alert">The linked projects could not be checked.</p>
          : projects.data.length ? <ul className="customer-list">{projects.data.map((project) => <li key={project.id}>
            <Link href={`/projects/${project.id}`} prefetch={false}><strong>{project.title}</strong> <ArrowRight size={14} aria-hidden /></Link>
            <small>{project.project_type}</small>
          </li>)}</ul> : <p className="muted">No projects have been linked yet.</p>}
      </div>
    </section>
  </Shell>;
}
