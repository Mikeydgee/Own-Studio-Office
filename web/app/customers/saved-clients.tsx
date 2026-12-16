import Link from 'next/link';
import { ArrowRight, Users } from 'lucide-react';

export type SavedClientRow = { id: string; display_name: string; company: string | null };

export function SavedClients({ rows }: { rows: SavedClientRow[] }) {
  if (!rows.length) return null;
  return <section className="panel customer-lookup" aria-labelledby="saved-clients-title">
    <div className="panel-heading">
      <div><p className="eyebrow">Client records</p><h2 id="saved-clients-title">Saved clients</h2></div>
      <Users size={19} strokeWidth={1.5} aria-hidden />
    </div>
    <div className="project-card-body">
      <ul className="customer-list">
        {rows.map((client) => <li key={client.id}>
          <Link href={`/customers/client/${client.id}`} prefetch={false}><strong>{client.display_name}</strong> <ArrowRight size={14} aria-hidden /></Link>
          {client.company && <small>{client.company}</small>}
        </li>)}
      </ul>
      {rows.length === 25 && <p className="customer-hint">Showing the 25 most recently saved clients.</p>}
    </div>
  </section>;
}
