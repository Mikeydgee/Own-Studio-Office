'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';

/**
 * Accessible dialog built on the native <dialog> element. It opens in the top
 * layer, traps keyboard focus, closes on Escape or a backdrop click, and returns
 * focus to the control that opened it. On open, focus lands on the heading
 * rather than the Close button so screen readers hear the dialog title first.
 */
export function IntegrationsDialog({ open, onClose, title, intro, wide = false, children }: {
  open: boolean;
  onClose: () => void;
  title: string;
  intro?: ReactNode;
  wide?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  const restoreTo = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) {
        restoreTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        dialog.showModal();
      }
      headingRef.current?.focus({ preventScroll: true });
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    if (open) return;
    const target = restoreTo.current;
    restoreTo.current = null;
    if (target && document.contains(target)) target.focus();
  }, [open]);

  return <dialog
    ref={ref}
    className={`ix-dialog${wide ? ' ix-dialog--wide' : ''}`}
    aria-labelledby={headingId}
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => { if (event.target === ref.current) onClose(); }}
  >
    <div className="ix-dialog-panel">
      <header className="ix-dialog-head">
        <h2 id={headingId} ref={headingRef} tabIndex={-1}>{title}</h2>
        <button type="button" className="ix-dialog-close" onClick={onClose} aria-label="Close dialog">×</button>
      </header>
      {intro && <div className="ix-dialog-intro">{intro}</div>}
      <div className="ix-dialog-content">{children}</div>
    </div>
  </dialog>;
}
