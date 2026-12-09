import 'server-only';
import { studioSupabaseSettings } from './config.ts';
import { integrationSettings, resolveVariable, supabaseOrigin, type SettingField, type SettingProblem, type SettingValue, type VercelVariable } from './integration-settings.ts';

const fields = Object.values(integrationSettings).flat();
const allowedMetadataKeys = new Set(fields.flatMap(({ key, override }) => override ? [key, override] : [key]));

export interface FieldStatus {
  saved: boolean;
  shared: boolean;
  blocked: boolean;
  override: boolean;
}

export type SettingsStatus =
  | { state: 'ready'; fields: Record<string, FieldStatus>; canDeploy: boolean }
  | { state: 'needs-connection' | 'unavailable' | 'old-deployment' };

function vercelContext() {
  const { STUDIO_VERCEL_TOKEN: token, STUDIO_VERCEL_TEAM_ID: team, VERCEL_PROJECT_ID: project,
    VERCEL_PROJECT_PRODUCTION_URL: domain, VERCEL_DEPLOYMENT_ID: deployment, VERCEL_ENV: environment,
    VERCEL_TARGET_ENV: target, VERCEL: hosted } = process.env;
  if (hosted !== '1' || environment !== 'production' || (target && target !== 'production') ||
      !token || !team || !/^team_[A-Za-z0-9]+$/.test(team) || !project || !/^prj_[A-Za-z0-9]+$/.test(project) ||
      !deployment || !/^dpl_[A-Za-z0-9]+$/.test(deployment) || !domain || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain)) return null;
  return { token, team, project, deployment, domain };
}

type VercelContext = NonNullable<ReturnType<typeof vercelContext>>;

function vercelRequest(context: VercelContext, path: string, options: { method?: 'GET' | 'POST' | 'PATCH'; body?: object; params?: Record<string, string> } = {}) {
  const url = new URL(`https://api.vercel.com${path}`);
  url.search = new URLSearchParams({ teamId: context.team, ...options.params }).toString();
  return fetch(url, {
    method: options.method ?? 'GET',
    headers: { Authorization: `Bearer ${context.token}`, 'Content-Type': 'application/json' },
    body: options.body ? JSON.stringify(options.body) : undefined,
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000)
  });
}

async function activeDeployment(context: VercelContext) {
  const response = await vercelRequest(context, `/v13/deployments/${encodeURIComponent(context.domain)}`);
  if (!response.ok) throw new Error('Vercel deployment unavailable');
  const deployment = await response.json() as { id?: string; projectId?: string; project?: { id?: string }; name?: string;
    target?: string; readyState?: string; prebuilt?: boolean; manualProvisioning?: unknown };
  const project = deployment.projectId ?? deployment.project?.id;
  return deployment.id === context.deployment && project === context.project && deployment.target === 'production' &&
    deployment.readyState === 'READY' && deployment.name && /^[a-zA-Z0-9_-]{1,100}$/.test(deployment.name)
    ? { name: deployment.name, canRedeploy: !deployment.prebuilt || deployment.manualProvisioning !== undefined } : null;
}

async function loadVariables(context: VercelContext) {
  const response = await vercelRequest(context, `/v10/projects/${context.project}/env`, { params: { decrypt: 'false' } });
  if (!response.ok) throw new Error('Vercel settings unavailable');
  const { envs } = await response.json() as { envs?: VercelVariable[] };
  if (!Array.isArray(envs)) throw new Error('Invalid Vercel settings response');
  return envs.filter((item) => allowedMetadataKeys.has(item.key)).map((item): VercelVariable => {
    if (typeof item.id !== 'string' || !item.id || (item.target && !Array.isArray(item.target))) throw new Error('Invalid Vercel variable metadata');
    return { id: item.id, key: item.key, target: item.target ?? [], type: item.type, gitBranch: item.gitBranch,
      customEnvironmentIds: item.customEnvironmentIds, configurationId: item.configurationId, edgeConfigId: item.edgeConfigId, system: item.system };
  });
}

export async function readSettingsStatus(): Promise<SettingsStatus> {
  const context = vercelContext();
  if (!context) return { state: 'needs-connection' };
  try {
    const active = await activeDeployment(context);
    if (!active) return { state: 'old-deployment' };
    const variables = await loadVariables(context);
    return { state: 'ready', canDeploy: active.canRedeploy, fields: Object.fromEntries(fields.map((field) => {
      const { saved, shared, blocked, useOverride } = resolveVariable(variables, field);
      return [field.key, { saved, shared, blocked, override: useOverride }];
    })) };
  } catch {
    return { state: 'unavailable' };
  }
}

async function validateSupabase(values: SettingValue[]): Promise<SettingProblem[]> {
  const auth = studioSupabaseSettings();
  const origin = supabaseOrigin(auth.url ?? '');
  const results = await Promise.all(values.map(async ({ field, value }): Promise<SettingProblem | null> => {
    // The active Auth project is the root of trust for Desk owner permissions.
    if (!origin || (field.key === 'SUPABASE_URL' && value !== origin)) {
      return { label: field.label, message: 'Use the current Desk Auth project.' };
    }
    if (field.key === 'SUPABASE_URL') return null;
    const isServer = field.key === 'SUPABASE_SECRET_KEY';
    try {
      const response = await fetch(new URL(isServer ? '/rest/v1/studio_members?select=user_id&limit=1' : '/auth/v1/settings', origin), {
        method: isServer ? 'HEAD' : 'GET', headers: { apikey: value, ...(isServer ? { Authorization: `Bearer ${value}` } : {}) },
        cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(6000)
      });
      await response.body?.cancel();
      if (response.ok) return null;
    } catch { /* Return a generic validation result without logging credentials. */ }
    return { label: field.label, message: 'Supabase could not verify this key for the current Desk project.' };
  }));
  return results.filter((item) => item !== null);
}

const result = (field: SettingField, message: string): SettingProblem => ({ label: field.label, message });

export async function writeSettings(values: SettingValue[], allowShared: boolean) {
  const context = vercelContext();
  if (!context || !await activeDeployment(context)) return { error: 'Open the current Desk deployment with Vercel settings enabled.' };
  const variables = await loadVariables(context);
  const updates = values.map((item) => ({ ...item, destination: resolveVariable(variables, item.field) }));
  const problems = updates.flatMap(({ field, destination }) => destination.blocked ?
    [result(field, 'This variable is managed externally or has conflicting entries in Vercel.')] :
    destination.shared && !allowShared ? [result(field, 'Confirm the update to its other environments.')] : []);
  const supabase = values.filter(({ field }) => field.key.startsWith('SUPABASE_'));
  if (supabase.length) problems.push(...await validateSupabase(supabase));
  if (problems.length) return { saved: [], problems };

  const outcomes = await Promise.all(updates.map(async ({ field, destination, value }) => {
    try {
      const { key, current } = destination;
      const path = current ? `/v9/projects/${context.project}/env/${encodeURIComponent(current.id)}` : `/v10/projects/${context.project}/env`;
      const response = await vercelRequest(context, path, {
        method: current ? 'PATCH' : 'POST', body: current ? { value, type: field.type } : { key, value, type: field.type, target: ['production'] }
      });
      if (!response.ok) throw new Error('Vercel rejected the change');
      if (!current) {
        const data = await response.json() as { created?: { key?: string } | Array<{ key?: string }>; failed?: unknown[] };
        const created = Array.isArray(data.created) ? data.created : [data.created];
        if (data.failed?.length || !created.some((item) => item?.key === key)) throw new Error('Vercel did not confirm the new variable');
      } else await response.body?.cancel();
      return { key, saved: field.label };
    } catch {
      return { key: null, problem: result(field, 'Vercel did not confirm the save. Check its permissions and try again.') };
    }
  }));
  return { saved: outcomes.flatMap((outcome) => outcome.saved ? [outcome.saved] : []),
    changedKeys: outcomes.flatMap((outcome) => outcome.key ? [outcome.key] : []),
    problems: outcomes.flatMap((outcome) => outcome.problem ? [outcome.problem] : []) };
}

export async function deploySavedSettings(): Promise<string | null> {
  const context = vercelContext();
  if (!context) return null;
  const active = await activeDeployment(context);
  if (!active?.canRedeploy) return null;
  const listing = await vercelRequest(context, '/v6/deployments', { params: { projectId: context.project, target: 'production', limit: '5' } });
  if (!listing.ok) return null;
  const { deployments } = await listing.json() as { deployments?: { state?: string; readyState?: string }[] };
  if (!Array.isArray(deployments) || deployments.some((item) => ['QUEUED', 'INITIALIZING', 'BUILDING'].includes(item.readyState ?? item.state ?? ''))) return null;
  const response = await vercelRequest(context, '/v13/deployments', {
    method: 'POST', params: { forceNew: '1' }, body: {
      name: active.name, project: context.project, deploymentId: context.deployment, target: 'production', meta: { action: 'redeploy' }
    }
  });
  if (!response.ok) return null;
  const { id } = await response.json() as { id?: string };
  return id && /^dpl_[A-Za-z0-9]+$/.test(id) ? id : null;
}
