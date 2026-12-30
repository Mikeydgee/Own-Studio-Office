'use client';

import Link from 'next/link';
import { useEffect, useRef, type ReactNode } from 'react';
import { useFormStatus } from 'react-dom';
import { X } from 'lucide-react';
import styles from './own-site.module.css';

/**
 * Accessible native dialog for own.site panels. Opening and closing are URL
 * based, so refresh, Back and sharing keep the same suggestion and panel open.
 * Escape, the close button and the backdrop close it and return focus.
 */
export function SiteDialog({ id, titleId, eyebrow, title, meta, closeHref, triggerKey, wide, children }: {
  id?: string; titleId: string; eyebrow: string; title: string; meta?: ReactNode;
  closeHref: string; triggerKey?: string; wide?: boolean; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (!node.open) node.showModal();
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
      if (node.open) node.close();
      const trigger = triggerKey ? document.querySelector<HTMLElement>(`[data-site-trigger="${triggerKey}"]`) : null;
      window.requestAnimationFrame(() => {
        if (trigger?.isConnected && !document.querySelector('dialog[open]')) trigger.focus({ preventScroll: true });
      });
    };
  }, [triggerKey]);

  const close = () => {
    if (closeRef.current) closeRef.current.click();
  };

  return <dialog ref={ref} id={id} className={`${styles.dialog} ${wide ? styles.dialogWide : ''}`}
    aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); close(); }}
    onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
    <div className={styles.sheet}>
      <header className={styles.sheetHead}>
        <div className={styles.sheetHeading}>
          <p className="eyebrow">{eyebrow}</p>
          <h2 id={titleId}>{title}</h2>
          {meta && <div className={styles.sheetMeta}>{meta}</div>}
        </div>
        <Link ref={closeRef} href={closeHref} scroll={false} prefetch={false} className={styles.closeButton} aria-label="Close dialog">
          <X size={18} aria-hidden />
        </Link>
      </header>
      <div className={styles.sheetBody}>{children}</div>
    </div>
  </dialog>;
}

/** Shows a pending label and blocks a double submit while a server action runs. */
export function SubmitButton({ children, pendingLabel, className = 'button' }: {
  children: ReactNode; pendingLabel?: string; className?: string;
}) {
  const { pending } = useFormStatus();
  return <button type="submit" className={className} disabled={pending}>
    {pending && pendingLabel ? pendingLabel : children}
  </button>;
}
