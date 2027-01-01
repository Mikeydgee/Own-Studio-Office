import { randomUUID } from 'node:crypto';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { requireMember } from '../../../../lib/access';
import { Shell } from '../../../shell';
import { CreateClientForm } from './form';

export const dynamic = 'force-dynamic';

export default async function AddClientPage() {
  const { db, owner } = await requireMember();
  if (!owner) notFound();
  const session = await db.rpc('studio_auth_session_active');
  if (session.error || session.data !== true) notFound();
  return <Shell active="customers" owner>
    <header className="page-heading customer-head"><div>
      <Link href="/customers" className="text-link customer-back"><ArrowLeft size={14} aria-hidden /> Back to Clients</Link>
      <p className="eyebrow">Studio-only client record</p>
      <h1>Add client<span className="period" aria-hidden="true" /></h1>
    </div></header>
    <section className="panel customer-lookup" aria-labelledby="new-contact">
      <div className="panel-heading"><h2 id="new-contact">Contact details</h2></div>
      <CreateClientForm request={randomUUID()} />
    </section>
  </Shell>;
}
