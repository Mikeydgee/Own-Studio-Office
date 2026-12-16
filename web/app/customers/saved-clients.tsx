'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { ArrowRight, Search, Users } from 'lucide-react';
import { browseSavedClients } from './saved-client-actions';
import type { SavedClientPage } from './saved-client-data';

export function SavedClients({ initial }: { initial: SavedClientPage }) {
  const [state, submit, pending] = useActionState(browseSavedClients, initial);
  const { term, cursors, rows, more } = state;

  return <section className="panel customer-lookup" aria-labelledby="saved-clients-title">
    <div className="panel-heading">
      <div><p className="eyebrow">Client records</p><h2 id="saved-clients-title">Saved clients</h2></div>
      <Users size={19} strokeWidth={1.5} aria-hidden />
    </div>
    <div className="project-card-body">
      <form action={submit} role="search" aria-label="Find saved clients" className="customer-lookup-form" key={term}>
        <label>Name, company or exact email
          <input type="search" name="term" defaultValue={term} maxLength={254} autoComplete="off" />
        </label>
        <button className="button" disabled={pending}><Search size={15} aria-hidden /> Search</button>
        {term && <button className="button secondary" name="mode" value="clear" disabled={pending}>Clear search</button>}
      </form>
      <p className="customer-hint">Studio-only contact records, most recently saved first. Each link opens one client.</p>
      <div aria-live="polite" aria-busy={pending}>
        {!rows ? <p className="notice" role="alert">Saved clients could not be loaded. Try searching again.</p>
          : rows.length ? <ul className="customer-list">
            {rows.map((client) => <li key={client.id}>
              <Link href={`/customers/client/${client.id}`} prefetch={false}>
                <strong>{client.display_name}</strong> <ArrowRight size={14} aria-hidden />
              </Link>
              {client.company && <small>{client.company}</small>}
            </li>)}
          </ul> : <p className="customer-hint">{cursors.length ? 'No more saved clients on this page.'
            : term ? 'No saved clients match that search.' : 'No client records have been saved yet.'}</p>}
      </div>
      {(cursors.length > 0 || more) && <form action={submit} className="project-buttons" aria-label="Saved client pages">
        {cursors.length > 0 && <button className="button secondary" name="mode" value="previous" disabled={pending}>Previous page</button>}
        {more && <button className="button secondary" name="mode" value="next" disabled={pending}>Next page</button>}
      </form>}
    </div>
  </section>;
}
