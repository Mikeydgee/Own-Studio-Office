'use client';

import { useEffect, useRef, useState, useTransition, type FormEvent } from 'react';
import { beginFactor, verifyFactor } from '../auth-actions';

export function AuthenticatorForm({ existing, next = '/' }: { existing?: string; next?: string }) {
  const [factor, setFactor] = useState(existing);
  const [secret, setSecret] = useState('');
  const [message, setMessage] = useState('');
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (factor) codeRef.current?.focus();
  }, [factor]);

  const copyKey = async () => {
    try {
      await navigator.clipboard.writeText(secret);
      setCopied(true);
      setMessage('');
    } catch {
      setMessage('The setup key could not be copied. Select it and copy it by hand.');
    }
  };

  if (!factor) return <>
    <p>Add Own. Studio Desk to your authenticator app with a setup key.</p>
    <button className="button" disabled={pending} onClick={() => start(async () => {
      setMessage('');
      const result = await beginFactor();
      if (result.secret) {
        setSecret(result.secret);
        setCopied(false);
        setFactor(result.factor);
      } else setMessage(result.message ?? 'Could not start setup.');
    })}>{pending ? 'Preparing…' : 'Get setup key'}</button>
    {message && <p role="alert" className="notice">{message}</p>}
  </>;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    start(async () => { setMessage((await verifyFactor(fields)).message); });
  };
  return <>
    <p className="sr-only" role="status">{secret ? 'Setup key ready. Add it to your authenticator, then enter the six-digit code.' : ''}</p>
    {secret ? <>
      <p>Choose a time-based account in your authenticator and enter this key. <code className="setup-key">{secret}</code></p>
      <button className="button secondary" type="button" onClick={copyKey}>{copied ? 'Copied' : 'Copy setup key'}</button>
    </> : <p>Enter the current code from your authenticator app.</p>}
    <form className="stack" onSubmit={submit}>
      <input type="hidden" name="factor" value={factor} />
      {next !== '/' && <input type="hidden" name="next" value={next} />}
      <label>Authenticator code<input ref={codeRef} name="code" required inputMode="numeric" pattern="[0-9]{6}" autoComplete="one-time-code" /></label>
      <button className="button" disabled={pending}>{pending ? 'Verifying…' : 'Open Studio Desk'}</button>
    </form>
    {message && <p role="alert" className="notice">{message}</p>}
  </>;
}
