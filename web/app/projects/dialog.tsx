'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import styles from './projects.module.css';

/** Accessible native dialog: focus trap, Escape and backdrop close, focus return. */
export function ProjectDialog({ titleId, eyebrow, title, meta, onClose, wide, children }: {
  titleId: string; eyebrow: string; title: string; meta?: ReactNode;
  onClose: () => void; wide?: boolean; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (!node.open) node.showModal();
    const previous = document.body.style.overflow;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
      if (node.open) node.close();
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);

  return <dialog ref={ref} className={`${styles.dialog} ${wide ? styles.dialogWide : ''}`} aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={styles.dialogSheet}>
      <header className={styles.dialogHead}>
        <div className={styles.dialogHeading}>
          <p className="eyebrow">{eyebrow}</p>
          <h2 id={titleId}>{title}</h2>
          {meta && <div className={styles.dialogMeta}>{meta}</div>}
        </div>
        <button type="button" className={styles.closeButton} onClick={onClose} aria-label="Close dialog">
          <X size={18} aria-hidden />
        </button>
      </header>
      <div className={styles.dialogBody}>{children}</div>
    </div>
  </dialog>;
}
