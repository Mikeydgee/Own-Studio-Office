'use client';

import { useEffect, useRef, useState } from 'react';

/** A document outcome, shown in a rendered window when the owner opens it. */
export function DocumentWindow({ title, body }: { title: string; body: string }) {
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  // Native <dialog>: modal focus trap, Escape close and focus return.
  useEffect(() => {
    const node = dialogRef.current;
    if (!node) return;
    if (open) {
      returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (!node.open) node.showModal();
      headingRef.current?.focus({ preventScroll: true });
      return;
    }
    if (node.open) node.close();
    const target = returnFocus.current;
    returnFocus.current = null;
    if (target?.isConnected) target.focus({ preventScroll: true });
  }, [open]);

  return <div className="handoff-outcome-document">
    <p className="muted">Document</p>
    <p><strong>{title}</strong></p>
    <button type="button" className="button secondary" onClick={() => setOpen(true)}>View document</button>
    <dialog ref={dialogRef} className="handoff-document-window" aria-labelledby="handoff-document-title"
      onCancel={(event) => { event.preventDefault(); setOpen(false); }}
      onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false); }}>
      {open && <div className="handoff-document-card">
        <div className="handoff-document-head">
          <h3 id="handoff-document-title" ref={headingRef} tabIndex={-1}>{title}</h3>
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
      </div>}
    </dialog>
  </div>;
}
