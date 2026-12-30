'use client';

import { useEffect, useRef, useState } from 'react';
import { oneTimeSecretCopy, type OneTimeSecretKind } from '../../lib/integrations-view';

/**
 * One-time display for a signing secret or API token. The value is shown once
 * after creation or rotation, with a copy action and a plain warning.
 */
export function SecretReveal({ value, kind, message, heading }: {
  value: string;
  kind: OneTimeSecretKind;
  message?: string;
  heading?: string;
}) {
  const copy = oneTimeSecretCopy(kind);
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle');
  const reset = useRef<number | undefined>(undefined);

  useEffect(() => {
    setCopied('idle');
    return () => { window.clearTimeout(reset.current); };
  }, [value]);

  async function copyValue() {
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        ok = true;
      }
    } catch { /* Fall through to the selection copy below. */ }
    if (!ok) {
      try {
        const area = document.createElement('textarea');
        area.value = value;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        ok = document.execCommand('copy');
        area.remove();
      } catch { ok = false; }
    }
    setCopied(ok ? 'copied' : 'failed');
    window.clearTimeout(reset.current);
    reset.current = window.setTimeout(() => setCopied('idle'), 5000);
  }

  return <div className="ix-secret" role="status">
    <strong>{heading ?? copy.title}</strong>
    <code>{value}</code>
    <div className="ix-secret-actions">
      <button type="button" className="button secondary" onClick={copyValue}>{copy.copyLabel}</button>
      <span className={copied === 'failed' ? 'ix-copy-failed' : 'muted'}>
        {copied === 'copied' ? copy.copiedLabel : copied === 'failed' ? 'Copy failed. Select the value and copy it.' : ''}
      </span>
    </div>
    <p className="ix-secret-warning">{copy.warning}</p>
    {message && <p className="ix-secret-message">{message}</p>}
  </div>;
}
