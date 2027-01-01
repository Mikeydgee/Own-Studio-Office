'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import styles from './growth.module.css';

/** Accessible native dialog: focus trap, Escape and backdrop close, scroll lock. */
export function GrowthDialog({ id, titleId, eyebrow, title, meta, onClose, wide, children }: {
  id?: string; titleId: string; eyebrow: string; title: string; meta?: ReactNode;
  onClose: () => void; wide?: boolean; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (!node.open) node.showModal();
    const previous = document.body.style.overflow;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.style.overflow = 'hidden';
    // Land on the dialog heading, not the Close button, so keyboard and screen
    // reader users hear what opened first.
    headingRef.current?.focus({ preventScroll: true });
    return () => {
      document.body.style.overflow = previous;
      if (node.open) node.close();
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);

  return <dialog ref={ref} id={id} className={`${styles.dialog} ${wide ? styles.dialogWide : ''}`}
    aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={styles.sheet}>
      <header className={styles.sheetHead}>
        <div className={styles.sheetHeading}>
          <p className="eyebrow">{eyebrow}</p>
          <h2 id={titleId} ref={headingRef} tabIndex={-1}>{title}</h2>
          {meta && <div className={styles.sheetMeta}>{meta}</div>}
        </div>
        <button type="button" className={styles.closeButton} onClick={onClose} aria-label="Close dialog">
          <X size={18} aria-hidden />
        </button>
      </header>
      <div className={styles.sheetBody}>{children}</div>
    </div>
  </dialog>;
}
