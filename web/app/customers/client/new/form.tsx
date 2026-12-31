'use client';

import { startTransition, useActionState, type FormEvent } from 'react';
import Link from 'next/link';
import { ClientContactFields } from '../contact-fields';
import { createSavedClient } from './actions';

export function CreateClientForm({ request }: { request: string }) {
  const [state, submit, pending] = useActionState(createSavedClient, { error: '' });
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const fields = new FormData(event.currentTarget);
    // Keep typed values when the server returns a validation or duplicate error.
    startTransition(() => submit(fields));
  }
  return <form action={submit} onSubmit={save} className="project-card-body stack" aria-busy={pending}>
    <input type="hidden" name="request" value={request} />
    <ClientContactFields />
    <p><label htmlFor="create-client-email">Email address (optional)</label><br />
      <input id="create-client-email" name="email" type="email" maxLength={254} autoComplete="email" />
    </p>
    <p className="muted">This saves a studio record. It does not invite the client or give them portal access.</p>
    {state.error && <p role="alert" className="notice">{state.error}</p>}
    <div className="project-buttons">
      <button type="submit" className="button" disabled={pending}>{pending ? 'Saving client…' : 'Save client'}</button>
      <Link href="/customers" className="text-link">Cancel</Link>
    </div>
  </form>;
}
