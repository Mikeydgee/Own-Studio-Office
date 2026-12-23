'use client';

import { useActionState, useState } from 'react';
import { ConfirmSubmit } from '../confirm-submit';
import { changeClientLink } from './client-link-action';

export function ClientLinkForm({ id, step }: { id: string; step?: string }) {
  const [state, action, pending] = useActionState(changeClientLink, {});
  const [copiedPath, setCopiedPath] = useState<string>();
  return <details className="panel project-edit">
    <summary>Client status link</summary>
    <form className="stack" action={action}>
      <input type="hidden" name="project" value={id} />
      <label>Next step to share<textarea name="step" maxLength={300} rows={3} defaultValue={step} /></label>
      <p className="muted">Anyone with the link can see the current stage and the next step you enter. Creating a link replaces the previous one.</p>
      <div className="project-buttons">
        <button className="button" disabled={pending} name="operation" value="publish">Create link</button>
        <ConfirmSubmit label="Revoke link" disabled={pending}
          question="Revoke the client status link for this project? The current link will stop working."
          confirmLabel="Yes, revoke link" keepLabel="Keep link"
          submitName="operation" submitValue="revoke" />
      </div>
    </form>
    {state.message && <p className="muted" role="status">{state.message}</p>}
    {state.path && <div className="project-buttons">
      <a className="text-link" href={state.path} target="_blank" rel="noreferrer">Open client view</a>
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
