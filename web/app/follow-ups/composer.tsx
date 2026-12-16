'use client';

import { useState } from 'react';
import { MailCheck } from 'lucide-react';
import { queueFollowupMessage, suggestFollowup } from './actions';

export function Composer({ id, email, draft, ai }: {
  id: string; email: string | null; draft: { subject: string; body: string }; ai: boolean;
}) {
  const [body, setBody] = useState(draft.body);
  const [confirmed, setConfirmed] = useState(false);
  const [previous, setPrevious] = useState<string | null>(null);
  const [proposal, setProposal] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function suggest() {
    setPending(true);
    setFailed(false);
    setProposal(null);
    try {
      const result = await suggestFollowup(id);
      setProposal(result);
      setFailed(!result);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  return (
    <form onChange={event => {
      if (event.target.getAttribute("name") !== 'confirmed') setConfirmed(false);
    }} action={queueFollowupMessage} className="stack followup-compose-form">
      <input type="hidden" name="followup" value={id} />
      <div className="form-grid">
        <label>To<input name="recipient" type="email" required maxLength={254}
          defaultValue={email ?? ''} placeholder="name@example.com" /></label>
        <label>Subject<input name="subject" required maxLength={160} defaultValue={draft.subject} /></label>
      </div>
      <label>Message<textarea name="body" required maxLength={10000} rows={7} value={body} onChange={event => setBody(event.target.value)} /></label>
      {ai && <>
        <small>AI uses the saved follow-up note. Check it for private details first.</small>
        <button type="button" className="button secondary" disabled={pending} onClick={suggest}>
          {pending ? 'Writing…' : 'Suggest a personal reply'}
        </button>
        <div role="status">{failed && 'AI unavailable. Your message is unchanged.'}</div>
        {proposal && <div className="stack">
          <strong>AI suggestion · check the details before using</strong>
          <p className="followup-suggestion">{proposal}</p>
          <button className="button secondary" type="button" onClick={() => {
            setPrevious(body);
            setBody(proposal);
            setConfirmed(false);
            setProposal(null);
          }}>Use this message</button>
        </div>}
        {previous !== null && <button type="button" className="quiet" onClick={() => {
          setBody(previous);
          setPrevious(null);
          setConfirmed(false);
        }}>Restore previous message</button>}
      </>}
      <label className="checkbox"><input checked={confirmed} onChange={event => setConfirmed(event.target.checked)} name="confirmed" type="checkbox" value="yes" required /> I approve this exact message and recipient.</label>
      <button className="button"><MailCheck size={15} aria-hidden /> Add to the approved email queue</button>
      <small>Nothing sends until you approve this exact message. The message leaves the list and moves to Recently contacted.</small>
    </form>
  );
}
