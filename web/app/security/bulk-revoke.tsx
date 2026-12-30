'use client';

import { useEffect, useRef, useState } from 'react';
import { revokeOtherSessions } from '../security-actions';

/** Two-step confirmation for ending every session except this window. */
export function BulkRevoke({ disabled }: { disabled: boolean }) {
  const [confirming, setConfirming] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (confirming) confirm.current?.focus();
  }, [confirming]);

  function cancel() {
    setConfirming(false);
    timer.current = window.setTimeout(() => trigger.current?.focus(), 0);
  }
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  if (!confirming) {
    return <button className="button secondary" type="button" ref={trigger} disabled={disabled}
      onClick={() => setConfirming(true)}>Sign out all other sessions</button>;
  }
  return <form action={revokeOtherSessions} className="inline-confirm" role="group" aria-label="Confirm sign out of other sessions">
    <p>End every listed session except this window. They will need to sign in again.</p>
    <div className="inline-confirm-actions">
      <button className="button" type="submit" ref={confirm}>Sign out other sessions</button>
      <button className="button secondary" type="button" onClick={cancel}>Cancel</button>
    </div>
  </form>;
}
