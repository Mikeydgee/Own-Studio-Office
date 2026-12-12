'use client';

import { useActionState, type ReactNode } from 'react';
import { connectVercelSettings, deployIntegrationSettings, saveIntegrationSettings, testAgentModel } from './settings-actions';

export function ConnectVercelForm({ needsTeam }: { needsTeam: boolean }) {
  const [state, action, pending] = useActionState(connectVercelSettings, {});
  return <form action={action} className="stack deploy-settings" autoComplete="off">
    {needsTeam && <label>Vercel team ID<input name="vercel-team" maxLength={100} required autoComplete="off" spellCheck={false} /></label>}
    <label>Vercel team-scoped access token<input name="vercel-token" type="password" maxLength={512} required autoComplete="new-password" spellCheck={false} /></label>
    <button className="button" disabled={pending}>{pending ? 'Connecting…' : 'Connect Vercel and deploy'}</button>
    {state.message && <p role={state.error ? 'alert' : 'status'} className={state.error ? 'notice' : 'muted'}>{state.message}</p>}
  </form>;
}

export function SettingsForm({ group, disabled, shared, title = 'Configure', children }: {
  group: string; disabled: boolean; shared: boolean; title?: string; children: ReactNode;
}) {
  const [state, action, pending] = useActionState(saveIntegrationSettings, {});
  return <details className="integration-settings">
    <summary>{title}</summary>
    <form action={action} autoComplete="off">
      <fieldset className="stack" disabled={disabled || pending}>
        <legend className="sr-only">Integration settings</legend>
        <input type="hidden" name="integration" value={group} />
        {children}
        {shared && <label className="checkbox"><input type="checkbox" name="update-shared" value="yes" /> Update settings marked shared across their existing Vercel environments.</label>}
        <button className="button secondary" disabled={pending || disabled}>{pending ? 'Saving…' : 'Save to Vercel'}</button>
      </fieldset>
      {state.message && <p role={state.error ? 'alert' : 'status'} className={state.error ? 'notice' : 'muted'}>{state.message}</p>}
      {Boolean(state.problems?.length) && <ul className="integration-problems">
        {state.problems?.map(({ label, message }) => <li key={label}><strong>{label}</strong> · {message}</li>)}
      </ul>}
    </form>
  </details>;
}

export function TestModelForm() {
  const [state, action, pending] = useActionState(testAgentModel, {});
  return <form action={action} className="stack">
    <button className="button secondary" disabled={pending}>{pending ? 'Testing…' : 'Test AI model'}</button>
    {state.message && <p role={state.error ? 'alert' : 'status'} className={state.error ? 'notice' : 'muted'}>{state.message}</p>}
  </form>;
}

export function DeploySettingsForm() {
  const [state, action, pending] = useActionState(deployIntegrationSettings, {});
  return <form action={action} className="stack deploy-settings">
    <button className="button" disabled={pending}>{pending ? 'Starting deployment…' : 'Deploy saved settings'}</button>
    {state.message && <p role={state.error ? 'alert' : 'status'} className={state.error ? 'notice' : 'muted'}>{state.message}</p>}
  </form>;
}
