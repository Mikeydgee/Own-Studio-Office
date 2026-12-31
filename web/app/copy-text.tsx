'use client';

import { useState } from 'react';

/** A small copy control for a suggested reply. */
export function CopyText({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [notice, setNotice] = useState('');
  return <span className="copy-text">
    <button type="button" className="quiet text-link" onClick={async () => {
      try {
        await navigator.clipboard.writeText(value);
        setNotice('Copied.');
      } catch {
        setNotice('Select the text and copy it.');
      }
    }}>{label}</button>
    <span className="copy-text-notice" role="status">{notice}</span>
  </span>;
}
