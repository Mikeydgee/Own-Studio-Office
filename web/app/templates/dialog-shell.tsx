'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import styles from './templates.module.css';

/** Accessible native dialog: focus trap, Escape and backdrop close, scroll lock. */
export function TemplateDialog({ id, titleId, eyebrow, title, meta, onClose, wide, children }: {
  id?: string; titleId: string; eyebrow: string; title: string; meta?: ReactNode;
  onClose: () => void; wide?: boolean; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!node.open) node.showModal();
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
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
          <h2 id={titleId}>{title}</h2>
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
