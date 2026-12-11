import { integrationSettings, type IntegrationGroup } from '../../lib/integration-settings';
import type { SettingsStatus } from '../../lib/vercel-integration-settings';
import { ConnectVercelForm, DeploySettingsForm, SettingsForm } from './settings-form';

function statusMessage(settings: SettingsStatus | undefined, preview: boolean) {
  if (preview) return 'Open a configured Desk deployment to save integration settings.';
  if (settings?.state === 'unavailable') return 'Vercel settings are unavailable. Check the management token and its team permissions.';
  if (settings?.state === 'old-deployment') return 'Open the current Desk domain to manage settings.';
  return 'Connect Vercel once with a team-scoped access token to enable setup from the Desk.';
}

export function SettingsConnection({ settings, preview = false }: { settings?: SettingsStatus; preview?: boolean }) {
  return <section className="panel integration integration-connection" aria-label="Vercel configuration">
    <h2>Vercel settings</h2>
    {settings?.state === 'ready' ? <>
      <p>Enter the settings you want to change. New values apply to this project’s production environment after deployment. Vercel stores credentials as Sensitive.</p>
      {settings.canDeploy ? <DeploySettingsForm /> : <p>Deploy from source in Vercel to activate saved settings on this project.</p>}
    </> : <>
      <p>{statusMessage(settings, preview)}</p>
      {settings?.canConnect && <ConnectVercelForm needsTeam={Boolean(settings.needsTeam)} />}
    </>}
  </section>;
}

export function SettingsFields({ group, settings, title }: { group: IntegrationGroup; settings?: SettingsStatus; title?: string }) {
  const status = settings?.state === 'ready' ? settings.fields : {};
  const fields = integrationSettings[group];
  return <SettingsForm group={group} title={title} disabled={settings?.state !== 'ready'} shared={fields.some(({ key }) => status[key]?.shared)}>
    {fields.map((field) => {
      const current = status[field.key];
      const hint = current?.blocked ? 'Managed in Vercel or provider settings' : current?.override ?
        'Desk override for a connected provider' : current?.saved ? 'Saved in Vercel · leave blank to keep it' : '';
      return <label key={field.key}>
        {field.label}
        {hint && <small className="muted">{hint}{current?.shared && ' · shared across environments'}</small>}
        {field.choices
          ? <select name={field.key} disabled={current?.blocked} defaultValue="">
            <option value="">Choose a provider</option>
            {field.choices.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
          </select>
          : field.multiline
            ? <textarea name={field.key} disabled={current?.blocked} rows={4} maxLength={field.maxLength} autoComplete="off" spellCheck={false} />
            : <input name={field.key} disabled={current?.blocked} type={field.type === 'sensitive' ? 'password' : 'text'} maxLength={field.maxLength}
              autoComplete={field.type === 'sensitive' ? 'new-password' : 'off'} autoCapitalize="none" spellCheck={false} />}
      </label>;
    })}
  </SettingsForm>;
}
