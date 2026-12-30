'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition, type FormEvent } from 'react';
import type { ContactFields } from '../../../../lib/client-contact';
import { ClientContactFields } from '../contact-fields';
import { requestClientEmailReview, saveClientContact } from './actions';

type Contact = ContactFields & { contact_version: number };
type Editor = { kind: 'details'; contact: Contact; email: string | null } | { kind: 'email'; email: string | null };

export function ContactDetails({ id, email, contact, emailReview }: {
  id: string; email: string | null; contact: Contact | null; emailReview: boolean;
}) {
  const router = useRouter();
  // Keep the original version/address with the form, even if the page refreshes mid-edit.
  const [editor, setEditor] = useState<Editor | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pending, startTransition] = useTransition();
  const opener = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!editor && opener.current) {
      opener.current.focus();
      opener.current = null;
    }
  }, [editor]);

  function open(next: Editor, button: HTMLButtonElement) {
    opener.current = button;
    setError('');
    setNotice('');
    setEditor(next);
  }

  function close(message = '') {
    setEditor(null);
    setError('');
    setNotice(message);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || pending) return;
    const form = new FormData(event.currentTarget);
    setError('');
    startTransition(async () => {
      try {
        if (editor.kind === 'details') {
          const saved = await saveClientContact(id, editor.contact.contact_version, form);
          if (!saved.ok) return setError(saved.error);
          close(saved.changed ? 'Client details saved.' : 'No changes to save.');
        } else {
          const review = await requestClientEmailReview(id, editor.email, String(form.get('new_email') ?? ''));
          if (!review.ok) return setError(review.error);
          router.push(`/ask?chat=${review.replyId}`);
        }
      } catch {
        setError(editor.kind === 'details' ? 'Refresh to check whether the changes were saved.'
          : 'Check Robin chat for the review before trying again.');
      }
    });
  }

  return <section className="panel customer-lookup" aria-labelledby="saved-client-details">
    <div className="panel-heading"><h2 id="saved-client-details">Contact details</h2></div>
    <div className="project-card-body stack">
      <p>Email: {editor ? (editor.email ?? 'Not supplied') : (email ?? 'Not supplied')}</p>
      {!editor && <>
        {contact ? <>
          <p>Phone: {contact.phone ?? 'Not supplied'}</p>
          <p>Preferred contact: {contact.contact_preference === 'phone' ? 'Phone'
            : contact.contact_preference === 'email' ? 'Email' : 'No preference'}</p>
          {contact.private_notes && <div><h3>Private notes</h3><p className="prose">{contact.private_notes}</p></div>}
        </> : <p className="muted">Additional details and contact editing are currently unavailable.</p>}
        {notice && <p role="status">{notice}</p>}
      </>}
      <div hidden={!!editor}><div className="project-buttons">
        {contact && <button className="button" type="button"
          onClick={(event) => open({ kind: 'details', contact, email }, event.currentTarget)}>Edit details</button>}
        {emailReview && <button className="button secondary" type="button"
          onClick={(event) => open({ kind: 'email', email }, event.currentTarget)}>{email ? 'Change email' : 'Add email'}</button>}
      </div></div>
      {editor && <form className="stack" method="post" autoComplete="off" onSubmit={submit} aria-busy={pending}>
        <fieldset className="stack" disabled={pending} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
          {editor.kind === 'details' ? <>
            <p className="muted">These changes apply only to this client record. They won’t change project details or Client Viewer access.</p>
            <ClientContactFields client={editor.contact} hasEmail={!!editor.email} />
          </> : <>
            <label>New email<input name="new_email" type="email" maxLength={254} required autoFocus /></label>
            <p className="muted">Review the address and any Client Viewer access in Robin chat. Nothing changes until you confirm there. No email or invitation will be sent.</p>
          </>}
        </fieldset>
        {error && <p role="alert" className="notice">{error}</p>}
        <div className="project-buttons">
          <button className="button" disabled={pending}>{editor.kind === 'details'
            ? pending ? 'Saving…' : 'Save changes'
            : pending ? 'Opening review…' : 'Review in Robin chat'}</button>
          <button className="button secondary" type="button" onClick={() => close()} disabled={pending}>Cancel</button>
        </div>
      </form>}
    </div>
  </section>;
}
