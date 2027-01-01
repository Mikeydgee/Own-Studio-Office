import { integrationCatalog, saveDeployCheckSteps, type CardStatus } from '../../lib/integrations-view';
import { integrationSettings, type IntegrationGroup } from '../../lib/integration-settings';
import type { SettingsStatus } from '../../lib/vercel-integration-settings';
import { ConnectVercelForm, DeploySettingsForm, SettingsForm } from './settings-form';

function connectionState(settings: SettingsStatus | undefined, preview: boolean): {
  status: CardStatus; label: string; tone: string; sentence: string; guide: ReturnType<typeof saveDeployCheckSteps>;
} {
  if (preview) {
    return {
      status: 'needs-owner', label: 'Preview', tone: 'queued',
      sentence: 'Open a configured Desk deployment to save integration settings.',
      guide: saveDeployCheckSteps(undefined, false)
    };
  }
  if (settings?.state === 'ready') {
    return {
      status: 'connected', label: 'Connected', tone: 'done',
      sentence: 'Vercel is connected. Enter a change, save it to Vercel, then deploy saved settings.',
      guide: saveDeployCheckSteps('ready', settings.canDeploy)
    };
  }
  if (settings?.state === 'unavailable') {
    return {
      status: 'unavailable', label: 'Unavailable', tone: 'failed',
      sentence: 'Vercel settings could not be read. Check that STUDIO_VERCEL_TOKEN and STUDIO_VERCEL_TEAM_ID can read this project.',
      guide: saveDeployCheckSteps('unavailable')
    };
  }
  if (settings?.state === 'old-deployment') {
    return {
      status: 'waiting-deploy', label: 'Old deployment', tone: 'attention',
      sentence: 'Open the current Desk domain to manage settings for the active deployment.',
      guide: saveDeployCheckSteps('old-deployment')
    };
  }
  return {
    status: 'needs-owner', label: 'Setup required', tone: 'attention',
    sentence: 'Connect Vercel once with a team-scoped access token to save settings from the Desk. Without it, set STUDIO_VERCEL_TOKEN and STUDIO_VERCEL_TEAM_ID in Vercel by hand.',
    guide: saveDeployCheckSteps('needs-connection')
  };
}

export function SettingsConnection({ settings, preview = false }: { settings?: SettingsStatus; preview?: boolean }) {
  const state = connectionState(settings, preview);
  const card = integrationCatalog.find((item) => item.id === 'vercel')!;
  return <section className="panel integration ix-card" id="vercel-settings" aria-labelledby="vercel-settings-title">
    <div className="integration-head">
      <span className="ix-card-label">Vercel settings</span>
      <span className="status" data-status={state.tone}>{state.label}</span>
    </div>
    <h2 id="vercel-settings-title">Save settings safely</h2>
    <p>{card.purpose}</p>
    <p className="ix-next"><strong>Next step:</strong> {state.sentence}</p>
    {settings?.state === 'ready' && <div className="ix-card-actions">
      {settings.canDeploy ? <DeploySettingsForm /> : <p className="muted">Deploy from source in Vercel to activate saved settings on this project.</p>}
    </div>}
    {settings?.state !== 'ready' && settings?.canConnect && <div className="ix-card-actions">
      <ConnectVercelForm needsTeam={Boolean(settings.needsTeam)} />
    </div>}
    <ol className="ix-steps" aria-label={state.guide.title}>
      {state.guide.steps.map((step, index) => <li key={step.title}>
        <strong>{index + 1}. {step.title}</strong>
        <span>{step.detail}</span>
      </li>)}
    </ol>
    {!preview && settings?.state === 'needs-connection' && <p className="muted ix-missing">Setup needs: <code>STUDIO_VERCEL_TOKEN</code>, <code>STUDIO_VERCEL_TEAM_ID</code>.</p>}
  </section>;
}

export function SettingsFields({ group, settings, title }: { group: IntegrationGroup; settings?: SettingsStatus; title?: string }) {
  const ready = settings?.state === 'ready';
  const status = ready ? settings.fields : {};
  const fields = integrationSettings[group];
  const savedCount = fields.filter(({ key }) => status[key]?.saved).length;
  const shared = fields.some(({ key }) => status[key]?.shared);
  const sharedScopes = [...new Set(fields.flatMap(({ key }) => status[key]?.shared ? (status[key]?.sharedWith ?? ['production', 'preview']) : []))];
  return <SettingsForm group={group} title={title ?? 'Enter settings'} disabled={!ready} shared={shared} sharedScopes={sharedScopes}
    trigger={savedCount > 0 ? 'Update settings' : 'Enter settings'}>
    {fields.map((field) => {
      const current = status[field.key];
      const hint = current?.blocked ? 'Managed in Vercel or provider settings' : current?.override ?
        'Desk override for a connected provider' : current?.saved ? 'Saved in Vercel · leave blank to keep it' : '';
      return <label key={field.key}>
        {field.label}
        {hint && <small className="muted">{hint}{current?.shared && current.sharedWith?.length ? ` · shared with ${current.sharedWith.join(', ')}` : ''}</small>}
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
