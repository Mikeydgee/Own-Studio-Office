import 'server-only';
import { studioSupabaseSettings } from './config.ts';
import { integrationSettings, resolveVariable, supabaseOrigin, type SettingField, type SettingProblem, type SettingValue, type VercelVariable } from './integration-settings.ts';

const fields = Object.values(integrationSettings).flat();
const allowedMetadataKeys = new Set(fields.flatMap(({ key, override }) => override ? [key, override] : [key]));
const managementKeys = ['STUDIO_VERCEL_TEAM_ID', 'STUDIO_VERCEL_TOKEN'];

export interface FieldStatus {
  saved: boolean;
  shared: boolean;
  blocked: boolean;
  override: boolean;
  /** Vercel environments this variable applies to, e.g. ['preview', 'production']. */
  sharedWith: string[];
}

export type SettingsStatus =
  | { state: 'ready'; fields: Record<string, FieldStatus>; canDeploy: boolean }
  | { state: 'needs-connection' | 'unavailable' | 'old-deployment'; canConnect?: boolean; needsTeam?: boolean };

function vercelInstallation() {
  const { VERCEL_PROJECT_ID: project,
    VERCEL_PROJECT_PRODUCTION_URL: domain, VERCEL_DEPLOYMENT_ID: deployment, VERCEL_ENV: environment,
    VERCEL_TARGET_ENV: target, VERCEL: hosted } = process.env;
  if (hosted !== '1' || environment !== 'production' || (target && target !== 'production') ||
      !project || !/^prj_[A-Za-z0-9]+$/.test(project) ||
      !deployment || !/^dpl_[A-Za-z0-9]+$/.test(deployment) || !domain || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain)) return null;
  return { project, deployment, domain };
}

function validTeam(value: string | undefined): value is string {
  return Boolean(value && /^team_[A-Za-z0-9]+$/.test(value));
}

function vercelContext(token = process.env.STUDIO_VERCEL_TOKEN, providedTeam?: string) {
  const installation = vercelInstallation();
  const configuredTeam = process.env.STUDIO_VERCEL_TEAM_ID;
  const team = validTeam(configuredTeam) ? configuredTeam : providedTeam;
  if (!installation || !token || !/^[A-Za-z0-9_-]{16,512}$/.test(token) || !validTeam(team)) return null;
  return { token, team, ...installation };
}

type VercelContext = NonNullable<ReturnType<typeof vercelContext>>;

/** PERF-05: stop waiting on a slow management API so the page can still render. */
const VERCEL_REQUEST_TIMEOUT_MS = 4_000;
const STATUS_CACHE_MS = 30_000;
const statusCache = new Map<string, { at: number; value: SettingsStatus }>();
const statusInflight = new Map<string, Promise<SettingsStatus>>();

function settingsCacheKey() {
  return JSON.stringify([
    process.env.VERCEL_PROJECT_ID ?? '', process.env.VERCEL_PROJECT_PRODUCTION_URL ?? '',
    process.env.VERCEL_DEPLOYMENT_ID ?? '', process.env.VERCEL_ENV ?? '',
    process.env.VERCEL_TARGET_ENV ?? '', process.env.VERCEL ?? '',
    process.env.STUDIO_VERCEL_TOKEN ?? '', process.env.STUDIO_VERCEL_TEAM_ID ?? ''
  ]);
}

/** Tests use this after they change the environment or deployment state. */
export function clearIntegrationSettingsCache() {
  statusCache.clear();
  statusInflight.clear();
}

function vercelRequest(context: VercelContext, path: string, options: { method?: 'GET' | 'POST' | 'PATCH'; body?: object; params?: Record<string, string> } = {}) {
  const url = new URL(`https://api.vercel.com${path}`);
  url.search = new URLSearchParams({ teamId: context.team, ...options.params }).toString();
  return fetch(url, {
    method: options.method ?? 'GET',
    headers: { Authorization: `Bearer ${context.token}`, 'Content-Type': 'application/json' },
    body: options.body ? JSON.stringify(options.body) : undefined,
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(VERCEL_REQUEST_TIMEOUT_MS)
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

async function loadVariables(context: VercelContext, management = false) {
  const response = await vercelRequest(context, `/v10/projects/${context.project}/env`, { params: { decrypt: 'false' } });
  if (!response.ok) throw new Error('Vercel settings unavailable');
  const { envs } = await response.json() as { envs?: VercelVariable[] };
  if (!Array.isArray(envs)) throw new Error('Invalid Vercel settings response');
  return envs.filter((item) => allowedMetadataKeys.has(item.key) || management && managementKeys.includes(item.key)).map((item): VercelVariable => {
    if (typeof item.id !== 'string' || !item.id || (item.target && !Array.isArray(item.target))) throw new Error('Invalid Vercel variable metadata');
    return { id: item.id, key: item.key, target: item.target ?? [], type: item.type, gitBranch: item.gitBranch,
      customEnvironmentIds: item.customEnvironmentIds, configurationId: item.configurationId, edgeConfigId: item.edgeConfigId, system: item.system };
  });
}

async function loadSettingsStatus(): Promise<SettingsStatus> {
  const connect = { canConnect: Boolean(vercelInstallation()), needsTeam: !validTeam(process.env.STUDIO_VERCEL_TEAM_ID) };
  const context = vercelContext();
  if (!context) return { state: 'needs-connection', ...connect };
  try {
    // Read the live deployment and its variables in one wave, not one after
    // the other. Both reads are needed before the status is ready.
    const [activeResult, variablesResult] = await Promise.allSettled([
      activeDeployment(context), loadVariables(context)
    ]);
    if (activeResult.status === 'rejected') return { state: 'unavailable', ...connect };
    const active = activeResult.value;
    if (!active) return { state: 'old-deployment' };
    if (variablesResult.status === 'rejected') return { state: 'unavailable', ...connect };
    const variables = variablesResult.value;
    return { state: 'ready', canDeploy: active.canRedeploy, fields: Object.fromEntries(fields.map((field) => {
      const { saved, shared, blocked, useOverride, sharedWith } = resolveVariable(variables, field);
      return [field.key, { saved, shared, blocked, override: useOverride, sharedWith }];
    })) };
  } catch {
    return { state: 'unavailable', ...connect };
  }
}

export async function readSettingsStatus(options: { fresh?: boolean } = {}): Promise<SettingsStatus> {
  const key = settingsCacheKey();
  const cached = statusCache.get(key);
  const now = Date.now();
  if (!options.fresh && cached && now - cached.at < STATUS_CACHE_MS) return cached.value;
  const pending = statusInflight.get(key);
  if (!options.fresh && pending) return pending;
  const load = loadSettingsStatus().then((value) => {
    statusCache.set(key, { at: Date.now(), value });
    statusInflight.delete(key);
    return value;
  }).catch((error) => {
    statusInflight.delete(key);
    throw error;
  });
  statusInflight.set(key, load);
  return load;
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

async function saveVariable(context: VercelContext, key: string, value: string, type: SettingField['type'], current?: VercelVariable) {
  const path = current ? `/v9/projects/${context.project}/env/${encodeURIComponent(current.id)}` : `/v10/projects/${context.project}/env`;
  const response = await vercelRequest(context, path, {
    method: current ? 'PATCH' : 'POST', body: current ? { value, type } : { key, value, type, target: ['production'] }
  });
  if (!response.ok) throw new Error('Vercel rejected the change');
  if (!current) {
    const data = await response.json() as { created?: { key?: string } | Array<{ key?: string }>; failed?: unknown[] };
    const created = Array.isArray(data.created) ? data.created : [data.created];
    if (data.failed?.length || !created.some((item) => item?.key === key)) throw new Error('Vercel did not confirm the new variable');
  } else await response.body?.cancel();
}

export async function writeSettings(values: SettingValue[], allowShared: boolean, useSupabaseOverrides = false) {
  const context = vercelContext();
  if (!context || !await activeDeployment(context)) return { error: 'Open the current Desk deployment with Vercel settings enabled.' };
  const variables = await loadVariables(context);
  const updates = values.map((item) => {
    const field = useSupabaseOverrides && item.field.override ? { ...item.field, key: item.field.override, override: undefined } : item.field;
    return { ...item, destination: resolveVariable(variables, field) };
  });
  const problems = updates.flatMap(({ field, destination }) => destination.blocked ?
    [result(field, 'This variable is managed externally or has conflicting entries in Vercel.')] :
    destination.shared && !allowShared ? [result(field, 'Confirm the update to its other environments.')] : []);
  const supabase = values.filter(({ field }) => field.key.startsWith('SUPABASE_'));
  if (supabase.length) problems.push(...await validateSupabase(supabase));
  if (problems.length) return { saved: [], problems };

  const outcomes = await Promise.all(updates.map(async ({ field, destination, value }) => {
    try {
      const { key, current } = destination;
      await saveVariable(context, key, value, field.type, current);
      return { key, saved: field.label };
    } catch {
      return { key: null, problem: result(field, 'Vercel did not confirm the save. Check its permissions and try again.') };
    }
  }));
  return { saved: outcomes.flatMap((outcome) => outcome.saved ? [outcome.saved] : []),
    changedKeys: outcomes.flatMap((outcome) => outcome.key ? [outcome.key] : []),
    problems: outcomes.flatMap((outcome) => outcome.problem ? [outcome.problem] : []) };
}

async function redeploy(context: VercelContext): Promise<string | null> {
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

export async function deploySavedSettings(): Promise<string | null> {
  const context = vercelContext();
  return context ? redeploy(context) : null;
}

export async function connectSettings(token: string, team: string) {
  const context = vercelContext(token, team);
  if (!context || !await activeDeployment(context)) return null;
  const response = await vercelRequest(context, `/v9/projects/${context.project}`);
  if (!response.ok) return null;
  const project = await response.json() as { id?: string; accountId?: string };
  if (project.id !== context.project || project.accountId !== context.team) return null;
  const variables = await loadVariables(context, true);
  const destinations = managementKeys.map((key) => resolveVariable(variables, { key, label: key, type: 'sensitive', maxLength: 512, parse: (value) => value }));
  if (destinations.some(({ blocked, shared }) => blocked || shared)) return null;
  const [teamVariable, tokenVariable] = destinations;
  if (!validTeam(process.env.STUDIO_VERCEL_TEAM_ID)) await saveVariable(context, teamVariable.key, context.team, 'plain', teamVariable.current);
  await saveVariable(context, tokenVariable.key, context.token, 'sensitive', tokenVariable.current);
  return { deployment: await redeploy(context).catch(() => null) };
}
