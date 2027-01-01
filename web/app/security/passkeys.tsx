'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { passkeyErrorMessage, type PasskeyItem } from '../../lib/auth-sessions';
import { passkeySupported, prepareCreationOptions, registrationCredential } from '../../lib/webauthn';
import { passkeyRegisterOptions, passkeyRegisterVerify, passkeyRemove, passkeyRename } from '../passkey-actions';

const stamp = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London'
});

function when(value?: string) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : stamp.format(date);
}

export function Passkeys({ initial, error, owner }: { initial: PasskeyItem[]; error: string | null; owner: boolean }) {
  const router = useRouter();
  const [passkeys, setPasskeys] = useState(initial);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [editing, setEditing] = useState('');
  const [confirming, setConfirming] = useState('');
  const confirmRef = useRef<HTMLButtonElement>(null);
  const triggers = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    if (confirming) confirmRef.current?.focus();
  }, [confirming]);

  function cancelRemove(passkeyId: string) {
    setConfirming('');
    window.setTimeout(() => triggers.current[passkeyId]?.focus(), 0);
  }

  const disabled = error === 'passkey_disabled';
  const loadFailed = Boolean(error) && !disabled;

  async function addPasskey() {
    setMessage(null);
    if (!passkeySupported()) {
      setMessage({ error: true, text: 'This browser cannot use passkeys. Try a current browser on this device.' });
      return;
    }
    setBusy('add');
    try {
      const start = await passkeyRegisterOptions();
      if (!('options' in start) || !start.options) {
        setMessage({ error: true, text: start.message ?? 'Passkey setup could not start.' });
        return;
      }
      const credential = await navigator.credentials.create({
        publicKey: prepareCreationOptions(start.options as unknown as Record<string, unknown>)
      }) as PublicKeyCredential | null;
      if (!credential) {
        setMessage({ error: true, text: 'No passkey was created. Try again.' });
        return;
      }
      const result = await passkeyRegisterVerify(start.challengeId, registrationCredential(credential));
      if (!('passkey' in result) || !result.passkey) {
        setMessage({ error: true, text: result.message ?? 'Passkey setup could not finish.' });
        return;
      }
      setPasskeys((current) => [...current, result.passkey as PasskeyItem]);
      setMessage({ error: false, text: 'Passkey added. You can use it on the sign-in page.' });
    } catch (error) {
      setMessage({ error: true, text: passkeyErrorMessage(error) });
    } finally {
      setBusy('');
    }
  }

  async function remove(passkey: PasskeyItem) {
    setConfirming('');
    setMessage(null);
    setBusy(passkey.id);
    try {
      const result = await passkeyRemove(passkey.id);
      if ('message' in result && result.message) {
        setMessage({ error: true, text: result.message });
        return;
      }
      setPasskeys((current) => current.filter((item) => item.id !== passkey.id));
      setMessage({ error: false, text: 'Passkey removed. You can still sign in with an email code.' });
    } catch (error) {
      setMessage({ error: true, text: passkeyErrorMessage(error) });
    } finally {
      setBusy('');
    }
  }

  async function rename(event: FormEvent<HTMLFormElement>, passkey: PasskeyItem) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get('name') ?? '');
    setMessage(null);
    setBusy(passkey.id);
    try {
      const result = await passkeyRename(passkey.id, name);
      if (!('passkey' in result) || !result.passkey) {
        setMessage({ error: true, text: result.message ?? 'The passkey name could not be saved.' });
        return;
      }
      const updated = result.passkey as PasskeyItem;
      setPasskeys((current) => current.map((item) => item.id === passkey.id ? { ...item, ...updated } : item));
      setEditing('');
      setMessage({ error: false, text: 'Passkey name saved.' });
    } catch (error) {
      setMessage({ error: true, text: passkeyErrorMessage(error) });
    } finally {
      setBusy('');
    }
  }

  const disabledCopy = owner
    ? <>Passkeys are not enabled for this Supabase project yet. Open Authentication → Passkeys in the Supabase dashboard, turn on passkey authentication, set the relying party ID to <code>own-studio-desk.vercel.app</code> and add your Desk origins. The operator runbook in <code>docs/runbooks/passkey-rollout.md</code> lists the exact fields.</>
    : <>Passkeys are not enabled for this Desk yet. Ask the studio owner to turn them on. You can still sign in with an email code and an authenticator code.</>;

  const disabledBadge = disabled || loadFailed;

  return <section className="panel security-panel passkey-panel">
    <header className="webhook-heading">
      <div>
        <p className="eyebrow">Passkeys</p>
        <h2>Sign in with this device</h2>
        <p>A passkey uses your fingerprint, face, screen lock or security key. It replaces the email code on the sign-in page. Your authenticator code is still asked for when two-step verification is on.</p>
      </div>
      <span className="status" data-status={disabledBadge ? 'failed' : passkeys.length ? 'done' : 'queued'}>
        {disabled ? 'Not enabled' : loadFailed ? 'Load failed' : passkeys.length ? `${passkeys.length} saved` : 'None yet'}
      </span>
    </header>

    {disabled && <p role="alert" className="notice">{disabledCopy}</p>}
    {loadFailed && <div role="alert" className="notice">
      <p>The passkey list could not be loaded. This is usually a temporary connection problem.</p>
      <button className="button secondary" type="button" onClick={() => router.refresh()}>Try again</button>
    </div>}

    {!disabled && !loadFailed && <>
      {passkeys.length === 0 && <p className="empty">No passkey is saved for this account. Add one on the device you use to sign in.</p>}
      {passkeys.length > 0 && <ul className="passkey-list">
        {passkeys.map((passkey) => <li className="passkey-row" key={passkey.id}>
          <div className="passkey-main">
            {editing === passkey.id
              ? <form className="passkey-rename" onSubmit={(event) => rename(event, passkey)}>
                <label>Passkey name<input name="name" required maxLength={120} defaultValue={passkey.friendly_name ?? ''} autoComplete="off" /></label>
                <div className="passkey-actions">
                  <button className="button secondary" disabled={busy === passkey.id}>Save name</button>
                  <button className="text-link" type="button" onClick={() => setEditing('')}>Cancel</button>
                </div>
              </form>
              : <strong>{passkey.friendly_name?.trim() || 'Passkey'}</strong>}
            <small>Added {when(passkey.created_at)} · Last used {passkey.last_used_at ? when(passkey.last_used_at) : 'not yet'}</small>
          </div>
          {editing !== passkey.id && <div className="passkey-actions">
            {confirming !== passkey.id && <button className="button secondary" type="button" onClick={() => setEditing(passkey.id)} disabled={Boolean(busy)}>Rename</button>}
            <button className="button secondary" type="button" ref={(node) => { triggers.current[passkey.id] = node; }}
              onClick={() => setConfirming(confirming === passkey.id ? '' : passkey.id)} disabled={Boolean(busy)}
              aria-expanded={confirming === passkey.id} aria-controls={`passkey-confirm-${passkey.id}`}>
              Remove
            </button>
          </div>}
          {confirming === passkey.id && <form id={`passkey-confirm-${passkey.id}`} className="inline-confirm" onSubmit={(event) => { event.preventDefault(); remove(passkey); }} aria-label={`Confirm remove ${passkey.friendly_name || 'Passkey'}`}>
            <p>Remove “{passkey.friendly_name?.trim() || 'Passkey'}”. You can still sign in with an email code.</p>
            <div className="inline-confirm-actions">
              <button className="button" type="submit" ref={confirmRef} disabled={busy === passkey.id}>
                {busy === passkey.id ? 'Removing…' : 'Remove passkey'}
              </button>
              <button className="button secondary" type="button" onClick={() => cancelRemove(passkey.id)}>Cancel</button>
            </div>
          </form>}
        </li>)}
      </ul>}

      <button className="button" type="button" onClick={addPasskey} disabled={Boolean(busy)}>
        {busy === 'add' ? 'Waiting for your passkey…' : 'Add a passkey'}
      </button>
    </>}

    {message && <p role={message.error ? 'alert' : 'status'} className={message.error ? 'notice' : 'security-notice'}>{message.text}</p>}
  </section>;
}
