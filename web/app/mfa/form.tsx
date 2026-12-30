'use client';

import { useEffect, useRef, useState, useTransition, type FormEvent } from 'react';
import { beginFactor, verifyFactor } from '../auth-actions';

export function AuthenticatorForm({ existing }: { existing?: string }) {
  const [factor, setFactor] = useState(existing);
  const [secret, setSecret] = useState('');
  const [message, setMessage] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const [pending, start] = useTransition();
  const codeRef = useRef<HTMLInputElement>(null);

  // The setup button disappears when the key appears, so move focus to the
  // code field and announce the change for keyboard and screen-reader users.
  useEffect(() => {
    if (!secret) return;
    codeRef.current?.focus();
  }, [secret]);

  if (!factor) return <>
    <p>Add Own. Studio Desk to your authenticator app with a setup key.</p>
    <button className="button" disabled={pending} onClick={() => start(async () => {
      setMessage('');
      setAnnouncement('');
      const next = await beginFactor();
      if (next.secret) {
        setSecret(next.secret);
        setFactor(next.factor);
        setAnnouncement('Setup key ready. Enter the six-digit code from your authenticator app.');
      } else setMessage(next.message ?? 'Could not start setup.');
    })}>{pending ? 'Preparing…' : 'Get setup key'}</button>
    <p className="sr-only" role="status" aria-live="polite">{announcement}</p>
    {message && <p role="alert" className="notice">{message}</p>}
  </>;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    start(async () => { setMessage((await verifyFactor(fields)).message); });
  };
  return <>
    <p className="sr-only" role="status" aria-live="polite">{announcement}</p>
    {secret ? <p>Choose a time-based account in your authenticator and enter this key. <code className="setup-key">{secret}</code></p>
      : <p>Enter the current code from your authenticator app.</p>}
    <form className="stack" onSubmit={submit}>
      <input type="hidden" name="factor" value={factor} />
      <label>Authenticator code<input ref={codeRef} name="code" required inputMode="numeric" pattern="[0-9]{6}" autoComplete="one-time-code" /></label>
      <button className="button" disabled={pending}>{pending ? 'Verifying…' : 'Open Studio Desk'}</button>
    </form>
    {message && <p role="alert" className="notice">{message}</p>}
  </>;
}
