'use client';

import { useActionState, useState } from 'react';
import { Check, Copy, ExternalLink, Eye, KeyRound, Link2, ShieldAlert } from 'lucide-react';
import type { ClientLinkPreview } from '../../lib/client-portal';
import type { ProjectPanelState } from '../../lib/project';
import { changeClientLink } from './client-link-action';
import { ProjectDialog } from './dialog';
import { useProjectPanel } from './panel-state';
import styles from './projects.module.css';

const PANELS = ['client-link', 'client-preview'] as const;

const linkExpiry = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London'
});

function ManageForm({ id, step, hasLink, onClose }: {
  id: string; step?: string; hasLink?: boolean; onClose: () => void;
}) {
  const [state, action, pending] = useActionState(changeClientLink, {});
  const [revoking, setRevoking] = useState(false);
  const [copied, setCopied] = useState<string>();

  if (state.path) {
    return <div className="stack">
      <p className="notice" role="status">{state.message}</p>
      <div className={styles.linkBox}>
        <p className="eyebrow">Client link</p>
        <code>{state.path}</code>
      </div>
      <p className="muted">Copy the link now. It is a capability URL, so treat it like a password. The full link is not shown again after you close this dialog.</p>
      <div className={styles.formActions}>
        <a className="button" href={state.path} target="_blank" rel="noreferrer"><ExternalLink size={15} aria-hidden /> Open client view</a>
        <button className="button secondary" type="button" onClick={async () => {
          try {
            await navigator.clipboard.writeText(new URL(state.path!, window.location.origin).href);
            setCopied(state.path);
          } catch {
            window.open(state.path, '_blank', 'noopener,noreferrer');
          }
        }}>{copied === state.path ? <><Check size={15} aria-hidden /> Copied</> : <><Copy size={15} aria-hidden /> Copy link</>}</button>
        <button className="button secondary" type="button" onClick={onClose}>Done</button>
      </div>
    </div>;
  }

  if (revoking) {
    return <div className="stack">
      <p className="notice" role="alert"><ShieldAlert size={15} aria-hidden /> Revoking stops the current client URL immediately. Anyone who saved the old link will see nothing. A new link would have a different URL.</p>
      <form action={action} className={styles.formActions}>
        <input type="hidden" name="project" value={id} />
        <input type="hidden" name="operation" value="revoke" />
        <button className="button" disabled={pending}>{pending ? 'Revoking…' : 'Revoke client link'}</button>
        <button type="button" className="button secondary" onClick={() => setRevoking(false)} disabled={pending}>Keep the link</button>
      </form>
      {state.message && <p className="notice" role="alert">{state.message}</p>}
    </div>;
  }

  return <div className="stack">
    <p className="prose">The link shows the current stage, the next step you enter, visible updates, client-visible decisions, quote status, payment status and sign-off. It never shows costs, internal notes, drawing issues or supplier data. It expires after 30 days.</p>
    <form action={action} className="stack">
      <input type="hidden" name="project" value={id} />
      <label>Next step to share<textarea name="step" maxLength={300} rows={3} defaultValue={step ?? ''} required autoFocus
        placeholder="For example, review the kitchen samples and approve the pendant position." /></label>
      <p className="muted">Creating a link replaces the previous one, so any older URL stops working. Copy the new link right after it is created.</p>
      {state.message && <p className="notice" role="alert">{state.message}</p>}
      <div className={styles.formActions}>
        <button className="button" disabled={pending} name="operation" value="publish">
          <KeyRound size={15} aria-hidden /> {pending ? 'Saving…' : hasLink ? 'Replace client link' : 'Create client link'}
        </button>
        {hasLink && <button type="button" className="button secondary" onClick={() => setRevoking(true)} disabled={pending}>Revoke link</button>}
        <button type="button" className="button secondary" onClick={onClose} disabled={pending}>Cancel</button>
      </div>
    </form>
  </div>;
}

function ClientPreview({ preview }: { preview: ClientLinkPreview }) {
  return <div className={styles.clientPreview}>
    <header className={styles.previewHead}>
      <p className="eyebrow">Own. Interior Design · Project update</p>
      <h3>{preview.title}</h3>
      <p className="muted">{preview.stage} · {preview.progress}% complete</p>
      <div className={styles.previewBar} aria-hidden><span style={{ width: `${preview.progress}%` }} /></div>
      {preview.nextStep ? <p className="prose">{preview.nextStep}</p>
        : <p className="notice" role="alert">No next step is set yet. Enter a next step before you share the link.</p>}
    </header>
    <div className={styles.previewGrid}>
      <section>
        <h4>Progress updates</h4>
        {preview.updates.length ? <ul className={styles.previewList}>
          {preview.updates.map((update, index) => <li key={`${update.title}-${index}`}>
            <strong>{update.title}</strong><small>{update.date}{update.hasPhoto ? ' · Photo attached' : ''}</small>
            <p>{update.note}</p>
          </li>)}
        </ul> : <p className="muted">No updates are shared yet.</p>}
      </section>
      <section>
        <h4>Decisions waiting for the client</h4>
        {preview.decisions.length ? <ul className={styles.previewList}>
          {preview.decisions.map((decision, index) => <li key={`${decision.title}-${index}`}>
            <strong>{decision.title}</strong>
            {decision.neededBy && <small>Needed by {decision.neededBy}</small>}
            <p>{decision.detail}</p>
          </li>)}
        </ul> : <p className="muted">No decision needs the client’s answer today.</p>}
        <dl className={styles.factRow}>
          <div><dt>Payment</dt><dd>{preview.payment}</dd></div>
          <div><dt>Sign-off</dt><dd>{preview.signoff}</dd></div>
        </dl>
      </section>
    </div>
    <p className="muted">Only client-designated fields appear here. Hidden updates and decisions, internal notes, costs and supplier data are excluded. The live page also shows the current quote status.</p>
  </div>;
}

export function ClientLinkForm({ id, step, hasLink, expiresAt, clientPreview, initialPanel }: {
  id: string; step?: string; hasLink?: boolean; expiresAt?: string | null;
  clientPreview: ClientLinkPreview; initialPanel?: ProjectPanelState | null;
}) {
  const { open, openPanel, close } = useProjectPanel(id, PANELS, initialPanel);
  const expiry = expiresAt ? new Date(expiresAt) : null;
  const active = Boolean(hasLink && expiry && Number.isFinite(expiry.getTime()) && expiry.getTime() > Date.now());

  return <>
    <section className="panel project-card" id="client-link" aria-labelledby="client-link-title">
      <div className="panel-heading">
        <div><p className="eyebrow">Owner only</p><h2 id="client-link-title">Client status link</h2></div>
        <span className="status" data-status={active ? 'done' : undefined}>{active ? 'Link active' : hasLink ? 'Link expired' : 'No active link'}</span>
      </div>
      <div className={`project-card-body ${styles.stack}`}>
        <p className="prose">A capability URL shows the client a safe project update. It works like a password: share it only with the client and revoke it when the project closes.</p>
        <dl className={styles.factRow}>
          <div><dt>Next step shared</dt><dd>{step || 'Not set'}</dd></div>
          <div><dt>Current link</dt><dd>{active && expiry ? `Works until ${linkExpiry.format(expiry)}` : hasLink ? 'Expired — create a new link' : 'None yet'}</dd></div>
        </dl>
        <div className={styles.cardActions}>
          <button type="button" className="button" onClick={() => openPanel('client-link', { hash: 'client-link' })}>
            <Link2 size={15} aria-hidden /> Manage link
          </button>
          <button type="button" className="button secondary" onClick={() => openPanel('client-preview', { hash: 'client-link' })}>
            <Eye size={15} aria-hidden /> Preview client view
          </button>
        </div>
      </div>
    </section>

    {open?.panel === 'client-link' && <ProjectDialog titleId="client-link-dialog-title" eyebrow="Owner only" title="Manage the client link"
      meta={<span>Only client-designated fields are shown. The link is a capability URL.</span>} onClose={close}>
      <ManageForm id={id} step={step} hasLink={hasLink} onClose={close} />
    </ProjectDialog>}
    {open?.panel === 'client-preview' && <ProjectDialog titleId="client-link-dialog-title" eyebrow="Preview" title="What the client sees" wide
      meta={<span>Built from client-designated fields only. No internal notes, costs, drawing issues or supplier data.</span>} onClose={close}>
      <ClientPreview preview={clientPreview} />
      <div className={styles.formActions}><button type="button" className="button secondary" onClick={close}>Close preview</button></div>
    </ProjectDialog>}
  </>;
}
