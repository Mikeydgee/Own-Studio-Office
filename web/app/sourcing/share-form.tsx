'use client';

import { useActionState, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Copy, Share2 } from 'lucide-react';
import {
  formatSourcingExpiry, sourcingSharePreview, sourcingStatusLabel, sourcingStatusTone,
  type SourcingItem, type SourcingProject
} from '../../lib/sourcing';
import { changeSourcingLink, type ShareLinkState } from './actions';
import { SourcingDialog } from './dialog-shell';
import styles from './sourcing.module.css';

export function ShareDialog({ project, activeExpiresAt, items, linksUnavailable, onClose }: {
  project: SourcingProject;
  activeExpiresAt?: string;
  items: SourcingItem[];
  linksUnavailable?: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [state, action, pending] = useActionState(changeSourcingLink, {} as ShareLinkState);
  const [copied, setCopied] = useState<'idle' | 'ok' | 'failed'>('idle');
  const [confirmReplace, setConfirmReplace] = useState(false);
  const active = Boolean(activeExpiresAt);
  const expiry = formatSourcingExpiry(activeExpiresAt);
  const preview = sourcingSharePreview(items);

  useEffect(() => {
    if (state.message) router.refresh();
  }, [state.message, router]);

  useEffect(() => {
    setCopied('idle');
    setConfirmReplace(false);
  }, [state.path, state.message]);

  const goodMessage = Boolean(state.path) || state.message === 'Share link revoked.';
  const absolutePath = state.path && typeof window !== 'undefined'
    ? new URL(state.path, window.location.origin).href
    : '';

  async function copyLink() {
    if (!state.path) return;
    try {
      await navigator.clipboard.writeText(new URL(state.path, window.location.origin).href);
      setCopied('ok');
    } catch {
      setCopied('failed');
    }
  }

  return <SourcingDialog id="sourcing-share-dialog" titleId="sourcing-share-title"
    eyebrow="Owner only · Client share link" title={project.title} onClose={onClose} wide>
    <p>Clients use this link to approve or decline each piece for 30 days. Only this project’s board is shown.</p>
    {linksUnavailable && <p className="notice" role="alert">
      The current share link state could not be loaded. Refresh before replacing or revoking it.
    </p>}
    <p className={styles.shareState}>
      {active ? `Link active${expiry ? ` until ${expiry}` : ''}.` : 'No active share link for this project.'}
    </p>

    <details className={styles.sharePreview}>
      <summary>What the client sees ({preview.length} {preview.length === 1 ? 'item' : 'items'})</summary>
      <p className={styles.smallNote}>
        The client board shows product details with quantity and finish. It never shows needed, expected,
        commitment or delivery dates, the linked decision, or void history. Voided items are hidden.
      </p>
      {preview.length
        ? <ul className={styles.shareList}>
          {preview.map((row) => <li key={row.id}>
            <div>
              <strong>{row.title}</strong>
              <small>{row.room}{row.supplier ? ` · ${row.supplier}` : ''}</small>
            </div>
            <div>
              <small>Quantity {row.quantity}</small>
              <small>{row.finish ? `Finish ${row.finish}` : 'Finish to confirm'}</small>
            </div>
            <span className="status" data-status={sourcingStatusTone(row.status)}>{sourcingStatusLabel[row.status]}</span>
          </li>)}
        </ul>
        : <p className="muted">This board has no active items to show yet.</p>}
    </details>

    <div className={styles.formStack}>
      {active && confirmReplace
        ? <div className="stack">
          <p className="notice" role="status">Replace the share link for this board? The old link will stop working.</p>
          <form action={action} className={styles.actionRow}>
            <input type="hidden" name="project" value={project.id} />
            <button className="button" name="operation" value="publish" disabled={pending}>Yes, replace link</button>
            <button className="button secondary" type="button" disabled={pending} onClick={() => setConfirmReplace(false)}>Keep current link</button>
          </form>
        </div>
        : <form action={action} className={styles.actionRow}>
          <input type="hidden" name="project" value={project.id} />
          {active
            ? <button className="button" type="button" disabled={pending} onClick={() => setConfirmReplace(true)}>
              <Share2 size={15} aria-hidden /> Replace link
            </button>
            : <button className="button" name="operation" value="publish" disabled={pending}>
              <Share2 size={15} aria-hidden /> Create share link
            </button>}
        </form>}
      {active && <form action={action} className="stack">
        <input type="hidden" name="project" value={project.id} />
        <input type="hidden" name="operation" value="revoke" />
        <label className="checkbox"><input type="checkbox" name="confirm" value="yes" required />
          I understand the current link stops working for clients.
        </label>
        <div><button className="button secondary" disabled={pending}>Revoke link</button></div>
      </form>}
    </div>

    {state.message && <p className="notice" role={goodMessage ? 'status' : 'alert'}>{state.message}</p>}
    {state.path && <div className={styles.linkBox}>
      <label>New share link — shown once
        <input readOnly value={absolutePath} onFocus={(event) => event.currentTarget.select()} aria-label="New share link" />
      </label>
      <div className={styles.actionRow}>
        <button className="button secondary" type="button" onClick={copyLink}>
          <Copy size={14} aria-hidden /> {copied === 'ok' ? 'Copied' : 'Copy link'}
        </button>
        <a className="text-link" href={state.path} target="_blank" rel="noreferrer">Open board</a>
      </div>
      {copied === 'ok' && <p className="muted" role="status">Link copied.</p>}
      {copied === 'failed' && <p className="notice" role="alert">Copy failed. Select the link above and copy it.</p>}
      <p className={styles.smallNote}>
        For security the Desk stores only a hash. Copy the link now; if it is lost, replace the link to create a new one.
      </p>
    </div>}

    <div className={styles.dialogActions}>
      <button type="button" className="button secondary" onClick={onClose}>Close</button>
    </div>
  </SourcingDialog>;
}
