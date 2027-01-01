'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { Search } from 'lucide-react';
import { customerHref } from '../../lib/customer';
import { browseClients } from './actions';
import type { DirectoryPage } from './directory-data';

export function CustomerDirectory({ initial }: { initial: DirectoryPage }) {
  const [state, submit, pending] = useActionState(browseClients, initial);
  const { entries, term, order, cursors, more } = state;
  return <section className="panel customer-lookup" aria-labelledby="client-directory-title">
    <div className="panel-heading">
      <div><p className="eyebrow">Browse the directory</p><h2 id="client-directory-title">Project clients</h2></div>
      <Search size={19} strokeWidth={1.5} aria-hidden />
    </div>
    <div className="project-card-body">
      <form action={submit} role="search" aria-label="Find project clients" className="customer-lookup-form"
        key={JSON.stringify([term, order])}>
        <label>Name or company<input type="search" name="term" defaultValue={term} maxLength={120} /></label>
        <label>Sort by<select name="order" defaultValue={order}>
          <option value="recent">Recently updated projects</option><option value="az">Name A–Z</option>
        </select></label>
        <button className="button" disabled={pending}><Search size={15} aria-hidden /> Search</button>
      </form>
      <p className="customer-hint">One entry per project. Each link opens that project’s record.</p>
      <div aria-live="polite" aria-busy={pending}>
        {!entries ? <p className="notice" role="alert">The client directory could not be loaded. Try searching again.</p>
          : entries.length
            ? <ul className="customer-list">
              {entries.map((entry) => <li key={entry.project_id}>
                <Link href={`/projects/${entry.project_id}`} prefetch={false}>
                  <strong>{entry.client_name ?? entry.client_company}</strong>
                  {' · '}{entry.project_title}
                </Link>
                <small>{entry.client_name ? entry.client_company ? `Company: ${entry.client_company}` : 'Client name only'
                  : 'Company client'}</small>
                {entry.client_name && <small>
                  <Link href={customerHref(entry.client_name)} prefetch={false}>Open customer record</Link>
                </small>}
              </li>)}
            </ul>
            : <p className="customer-hint">{cursors.length ? 'No more project clients on this page.'
              : term ? 'No project clients match that search.' : 'No projects have a client name or company recorded yet.'}</p>}
      </div>
      {(cursors.length > 0 || more) && <form action={submit} className="project-buttons" aria-label="Client directory pages">
        {cursors.length > 0 && <button className="button secondary" name="mode" value="previous" disabled={pending}>Previous page</button>}
        {more && <button className="button secondary" name="mode" value="next" disabled={pending}>Next page</button>}
      </form>}
    </div>
  </section>;
}
