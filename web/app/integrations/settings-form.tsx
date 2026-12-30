'use client';

import { useState, type ReactNode } from 'react';
import { IntegrationsDialog } from './modal';
import { usePreservedFormAction } from './form-action';
import { connectVercelSettings, deployIntegrationSettings, saveIntegrationSettings, testAgentModel } from './settings-actions';

export function ConnectVercelForm({ needsTeam }: { needsTeam: boolean }) {
  const [open, setOpen] = useState(false);
  const { state, pending, submit } = usePreservedFormAction(connectVercelSettings, {} as { message?: string; error?: boolean });
  const done = Boolean(state.message && !state.error);
  return <>
    <button type="button" className="button" onClick={() => setOpen(true)} aria-haspopup="dialog">Connect Vercel</button>
    <IntegrationsDialog
      open={open}
      onClose={() => setOpen(false)}
      title="Connect Vercel"
      intro={<p>Use a team-scoped Vercel access token that can read this project and edit its environment variables. The Desk checks the token before it saves anything. It is stored as Sensitive in Vercel.</p>}
    >
      <form onSubmit={submit} className="stack" autoComplete="off">
        {needsTeam && <label>Vercel team ID<input name="vercel-team" maxLength={100} required autoComplete="off" spellCheck={false} /></label>}
        <label>Vercel team-scoped access token<input name="vercel-token" type="password" maxLength={512} required autoComplete="new-password" spellCheck={false} /></label>
        <button className="button" disabled={pending}>{pending ? 'Connecting…' : 'Connect Vercel and deploy'}</button>
        {state.message && <p role={state.error ? 'alert' : 'status'} className={state.error ? 'notice' : 'security-notice'}>{state.message}</p>}
        <div className="ix-dialog-actions">
          <button type="button" className="button secondary" onClick={() => setOpen(false)} disabled={pending}>{done ? 'Done' : 'Cancel'}</button>
        </div>
      </form>
    </IntegrationsDialog>
  </>;
}

export function SettingsForm({ group, disabled, shared, sharedScopes = [], title = 'Configure', trigger, children }: {
  group: string; disabled: boolean; shared: boolean; title?: string; trigger?: string;
  sharedScopes?: string[]; children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const { state, pending, submit } = usePreservedFormAction(saveIntegrationSettings, {} as {
    message?: string; error?: boolean; problems?: Array<{ label: string; message: string }>;
  });
  const problems = state.problems ?? [];
  const saved = Boolean(state.message && !state.error && problems.length === 0);
  const label = trigger ?? (title === 'Configure' ? 'Configure' : title);
  return <>
    <button type="button" className="button secondary ix-configure" onClick={() => setOpen(true)} disabled={disabled} aria-haspopup="dialog">
      {label}
    </button>
    {disabled && <p className="muted ix-configure-hint">Connect Vercel and deploy once to enable this form.</p>}
    <IntegrationsDialog
      open={open}
      onClose={() => { if (!pending) setOpen(false); }}
      title={title}
      wide
      intro={<p>Blank fields keep their current value. Saving writes to Vercel only; the change takes effect after <strong>Deploy saved settings</strong>. Existing values are never shown here.</p>}
    >
      <form onSubmit={submit} autoComplete="off" className="ix-form">
        <fieldset className="stack" disabled={pending}>
          <legend className="sr-only">{title}</legend>
          <input type="hidden" name="integration" value={group} />
          {children}
          {shared && <label className="checkbox ix-shared-confirm">
            <input type="checkbox" name="update-shared" value="yes" />
            <span>I confirm this update should also change the existing value{sharedScopes.length > 1 ? ` shared across ${sharedScopes.join(', ')}` : ' shared across environments'} in Vercel.</span>
          </label>}
          {state.message && <p role={state.error ? 'alert' : 'status'} className={state.error ? 'notice' : 'security-notice'}>{state.message}</p>}
          {problems.length > 0 && <ul className="integration-problems" role="alert">
            {problems.map(({ label: fieldLabel, message }) => <li key={fieldLabel}><strong>{fieldLabel}</strong> · {message}</li>)}
          </ul>}
          <div className="ix-dialog-actions">
            <button className="button" disabled={pending}>{pending ? 'Saving…' : 'Save to Vercel'}</button>
            <button type="button" className="button secondary" onClick={() => setOpen(false)} disabled={pending}>{saved ? 'Done' : 'Cancel'}</button>
          </div>
        </fieldset>
      </form>
    </IntegrationsDialog>
  </>;
}

export function TestModelForm() {
  const { state, pending, submit } = usePreservedFormAction(testAgentModel, {} as { message?: string; error?: boolean });
  return <form onSubmit={submit} className="stack ix-inline-form">
    <button className="button secondary" disabled={pending}>{pending ? 'Testing…' : 'Test AI model'}</button>
    {state.message && <p role={state.error ? 'alert' : 'status'} className={state.error ? 'notice' : 'muted'}>{state.message}</p>}
  </form>;
}

export function DeploySettingsForm() {
  const { state, pending, submit } = usePreservedFormAction(deployIntegrationSettings, {} as { message?: string; error?: boolean });
  return <form onSubmit={submit} className="stack deploy-settings ix-inline-form">
    <button className="button" disabled={pending}>{pending ? 'Starting deployment…' : 'Deploy saved settings'}</button>
    {state.message && <p role={state.error ? 'alert' : 'status'} className={state.error ? 'notice' : 'muted'}>{state.message}</p>}
  </form>;
}
