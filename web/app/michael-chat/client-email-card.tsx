'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { ChatMessage } from '../../lib/chat';
import { applyRobinClientEmailChange } from './actions';

type Change = NonNullable<ChatMessage['clientEmailChange']>;
const accessExpiry = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London'
});

function expiryLabel(value: string | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? accessExpiry.format(date) : null;
}

export function RobinClientEmailCard({ replyId, change }: { replyId: string; change: Change }) {
  const heading = useId();
  const effects = useId();
  const [confirmedKey, setConfirmedKey] = useState<string | null>(null);
  const [saved, setSaved] = useState<Change | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const moveFocus = useRef(false);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const current = change.applied ? change : (saved ?? change);
  const transfers = current.projects.length > 0;
  const published = current.projects.some((project) => project.published);
  const sharedLinks = [
    current.legacyProjectLinks ? `${current.legacyProjectLinks} project` : null,
    current.legacySourcingLinks ? `${current.legacySourcingLinks} sourcing` : null
  ].filter(Boolean).join(', ');
  // Hold the checkbox to the exact scope the owner read, not just the reply ID.
  const approvalKey = JSON.stringify([current.clientId, current.clientName, current.oldEmail, current.newEmail,
    current.projects.map(({ id, title, published, expiresAt }) => [id, title, published, expiresAt] as const)
      .sort(([a], [b]) => a.localeCompare(b)),
    current.legacyProjectLinks, current.legacySourcingLinks]);
  const confirmed = confirmedKey === approvalKey;

  useEffect(() => {
    if (current.applied && moveFocus.current) {
      moveFocus.current = false;
      statusRef.current?.focus();
    }
  }, [current.applied]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!confirmed || busy.current || current.applied) return;
    const form = event.currentTarget;
    busy.current = true;
    setPending(true);
    setError(null);
    try {
      // The server rechecks the stored proposal; no email, client or grant IDs come from the browser.
      const result = await applyRobinClientEmailChange(replyId);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      if (!result.change.applied) {
        setError('The email change could not be confirmed. Open the client to check the saved details.');
        return;
      }
      moveFocus.current = form.contains(document.activeElement) || document.activeElement === document.body;
      setSaved(result.change);
    } catch {
      setError('The email change could not be confirmed. Open the client to check the saved details.');
    } finally {
      busy.current = false;
      setPending(false);
    }
  };

  return <section className="chat-intake chat-email-change" aria-labelledby={heading}>
    <h3 id={heading}>Client email change</h3>
    <p ref={statusRef} tabIndex={-1} className="chat-intake-status">
      <span role="status">{current.applied ? 'Client email changed' : 'Not applied'}</span>
    </p>
    <dl className="chat-email-addresses">
      <div><dt>Client</dt><dd>{current.clientName}</dd></div>
      <div><dt>{current.applied ? 'Previous email' : 'Current email'}</dt><dd>{current.oldEmail ?? 'No email saved'}</dd></div>
      <div><dt>New email</dt><dd>{current.newEmail}</dd></div>
    </dl>
    <div className="chat-email-projects" id={effects}>
      {transfers ? <>
        <h4>{current.applied ? 'Client Viewer access transferred' : 'Client Viewer access to transfer'}</h4>
        <ul>{current.projects.map(({ id, title, published, expiresAt }) => {
          const expiry = expiryLabel(expiresAt);
          return <li key={id}>
            <Link className="text-link" href={`/projects/${id}`} prefetch={false}>{title}</Link>
            {!published && <small className="chat-intake-hint">Not published in Client Viewer</small>}
            {expiry && <small className="chat-intake-hint">Access expires <time dateTime={expiresAt}>{expiry}</time></small>}
          </li>;
        })}</ul>
        <p className="chat-intake-hint">{current.applied
          ? 'The old address no longer has named access to these projects, even from an existing session.'
          : 'The old address will lose named access to these projects, even from an existing session.'}
          {published ? ' Use the new address at Client sign-in for published projects.' : ' These projects will stay unpublished.'}
        </p>
      </> : <p className="chat-intake-hint">{current.applied
        ? 'No Client Viewer access was transferred.'
        : 'No Client Viewer access will be granted or transferred. Only the saved contact email will change.'}</p>}
      <p className="chat-intake-hint">Existing shared links{sharedLinks ? ` (${sharedLinks})` : ''} stay unchanged.
        {sharedLinks && ' Anyone who already has one may still be able to use it.'} Past approvals stay with the original person; already-approved emails keep their original recipients.</p>
      <p className="chat-intake-hint">{current.applied ? 'No invitation or email was sent.' : 'This change won’t send an invitation or email.'}</p>
    </div>
    {current.applied ? <div className="chat-intake-actions">
      <Link className="text-link" href={`/customers/client/${current.clientId}`} prefetch={false}>Open client</Link>
    </div> : <form className="chat-email-confirm" onSubmit={submit} aria-describedby={effects} aria-busy={pending}>
      <label><input type="checkbox" checked={confirmed} disabled={pending}
        onChange={(event) => setConfirmedKey(event.currentTarget.checked ? approvalKey : null)} />
        {transfers ? 'I checked both addresses and the listed project access.'
          : current.oldEmail ? 'I checked both addresses.' : 'I checked the client and the new address.'}
      </label>
      <button className="button" disabled={!confirmed || pending}>
        {pending ? 'Changing email…' : 'Confirm email change'}
      </button>
    </form>}
    {error && <p className="chat-intake-error" role="alert">{error}</p>}
  </section>;
}
