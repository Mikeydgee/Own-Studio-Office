'use client';

import { useState } from 'react';
import { passkeyErrorMessage } from '../../lib/auth-sessions';
import { withLocationHash } from '../../lib/auth-next';
import { authenticationCredential, passkeySupported, prepareRequestOptions } from '../../lib/webauthn';
import { passkeySignInOptions, passkeySignInVerify } from '../passkey-actions';

export function PasskeySignIn({ next = '/' }: { next?: string }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function signIn() {
    setMessage('');
    if (!passkeySupported()) {
      setMessage('This browser cannot use passkeys. Use the email code below.');
      return;
    }
    setBusy(true);
    try {
      const start = await passkeySignInOptions();
      if (!('options' in start) || !start.options) {
        setMessage(start.message ?? 'Passkey sign-in could not start.');
        return;
      }
      const credential = await navigator.credentials.get({
        publicKey: prepareRequestOptions(start.options as unknown as Record<string, unknown>)
      }) as PublicKeyCredential | null;
      if (!credential) {
        setMessage('No passkey was selected. Try again or use the email code.');
        return;
      }
      const result = await passkeySignInVerify(start.challengeId, authenticationCredential(credential));
      if ('message' in result && result.message) {
        setMessage(result.message);
        return;
      }
      window.location.assign(withLocationHash(next, window.location.hash));
    } catch (error) {
      setMessage(passkeyErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return <div className="passkey-signin">
    <button className="button secondary" type="button" onClick={signIn} disabled={busy}>
      {busy ? 'Waiting for your passkey…' : 'Sign in with a passkey'}
    </button>
    <p className="muted">Use a passkey saved on this device or in your password manager. After a passkey, you still enter your authenticator code when two-step verification is on.</p>
    {message && <p role="alert" className="notice">{message}</p>}
  </div>;
}
