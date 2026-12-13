'use client';

import { useState } from 'react';

/** One copyable block from a campaign plan. */
export function CopyField({ label, value }: { label: string; value: string }) {
  const [notice, setNotice] = useState('');
  if (!value.trim()) return null;
  return <div className="social-copy">
    <div className="social-copy-head">
      <span>{label}</span>
      <button type="button" className="quiet text-link" aria-label={`Copy ${label.toLowerCase()}`}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setNotice('Copied.');
          } catch {
            setNotice('Select the text and copy it.');
          }
        }}>Copy</button>
    </div>
    <pre>{value}</pre>
    <p role="status">{notice}</p>
  </div>;
}
