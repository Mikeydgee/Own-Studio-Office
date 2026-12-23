'use client';

import { useState } from 'react';
import { useDialogFocus } from '../dialog-focus';

/** A document outcome, shown in a rendered window when the owner opens it. */
export function DocumentWindow({ title, body }: { title: string; body: string }) {
  const [open, setOpen] = useState(false);
  const dialogRef = useDialogFocus<HTMLDivElement>(open, () => setOpen(false));
  return <div className="handoff-outcome-document">
    <p className="muted">Document</p>
    <p><strong>{title}</strong></p>
    <button type="button" className="button secondary" onClick={() => setOpen(true)}>View document</button>
    {open && <div className="handoff-document-window" role="presentation"
      onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false); }}>
      <div ref={dialogRef} tabIndex={-1} className="handoff-document-card" role="dialog" aria-modal="true" aria-labelledby="handoff-document-title">
        <div className="handoff-document-head">
          <h3 id="handoff-document-title">{title}</h3>
          <button type="button" className="quiet" onClick={() => setOpen(false)}>Close</button>
        </div>
        <div className="handoff-document-body">
          {body.split(/\n{2,}/).map((block, index) => {
            const lines = block.split('\n');
            return <div key={index} className="handoff-document-block">
              {lines.map((line, lineIndex) => line.startsWith('#')
                ? <h4 key={lineIndex}>{line.replace(/^#+\s*/, '')}</h4>
                : <p key={lineIndex}>{line}</p>)}
            </div>;
          })}
        </div>
      </div>
    </div>}
  </div>;
}
