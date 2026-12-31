'use client';

import { useState } from 'react';
import { useActionState } from 'react';
import { Share2 } from 'lucide-react';
import { changeSourcingLink } from './actions';
import { ConfirmSubmit } from '../confirm-submit';
import styles from './sourcing.module.css';

export function ShareForm({ project, active }: { project: string; active: boolean }) {
  const [state, action, pending] = useActionState(changeSourcingLink, {});
  const [copiedPath, setCopiedPath] = useState<string>();

  return <details className={styles.share}>
    <summary><Share2 size={15} aria-hidden /> {active ? 'Board share link is active' : 'Share this board'}</summary>
    <form className="stack" action={action}>
      <input type="hidden" name="project" value={project} />
      <p className="muted">Anyone with the link can approve or decline each piece for 30 days. No other project data is shown.</p>
      <div className="project-buttons">
        {active
          ? <ConfirmSubmit label="Replace link" disabled={pending}
              question="Replace the share link for this board? The old link will stop working."
              confirmLabel="Yes, replace link" keepLabel="Keep current link"
              submitName="operation" submitValue="publish" />
          : <button className="button secondary" name="operation" value="publish" disabled={pending}>
              Create share link
            </button>}
        {active && <ConfirmSubmit label="Revoke link" disabled={pending}
          question="Revoke the share link for this board? The current link will stop working."
          confirmLabel="Yes, revoke link" keepLabel="Keep link"
          submitName="operation" submitValue="revoke" />}
      </div>
    </form>
    {state.message && <p className="muted" role="status">{state.message}</p>}
    {state.path && <div className="project-buttons">
      <a className="text-link" href={state.path} target="_blank" rel="noreferrer">Open board</a>
      <button className="button secondary" type="button" onClick={async () => {
        if (!state.path) return;
        try {
          await navigator.clipboard.writeText(new URL(state.path, window.location.origin).href);
          setCopiedPath(state.path);
        } catch {
          window.open(state.path, '_blank', 'noopener,noreferrer');
        }
      }}>{copiedPath === state.path ? 'Copied' : 'Copy link'}</button>
    </div>}
  </details>;
}
