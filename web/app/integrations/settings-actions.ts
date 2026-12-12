'use server';

import { revalidatePath } from 'next/cache';
import { requireMember } from '../../lib/access';
import { resendUsesOAuth } from '../../lib/config';
import { integrationSettings, integrationValues, type IntegrationGroup, type SettingProblem } from '../../lib/integration-settings';
import { testModelConnection } from '../../lib/model';
import { connectSettings, deploySavedSettings, writeSettings } from '../../lib/vercel-integration-settings';

interface ActionState {
  message?: string;
  error?: boolean;
  problems?: SettingProblem[];
}

export async function connectVercelSettings(_: ActionState, form: FormData): Promise<ActionState> {
  const { owner, uid } = await requireMember();
  if (!owner) return { error: true, message: 'Only the studio owner can connect Vercel.' };
  const token = form.get('vercel-token');
  const team = form.get('vercel-team') ?? '';
  if (typeof token !== 'string' || typeof team !== 'string') return { error: true, message: 'Enter the Vercel connection details.' };
  try {
    const result = await connectSettings(token.trim(), team.trim());
    if (!result) return { error: true, message: 'Vercel could not verify write access to this project. Check the token’s team and permissions.' };
    console.info('Studio Desk Vercel connection saved', { actor: uid, deployment: result.deployment });
    return { message: result.deployment ? 'Vercel is connected. Refresh once the new deployment is ready.' :
      'The token is saved in Vercel. Deploy this project from source once to activate the connection.' };
  } catch {
    return { error: true, message: 'The Vercel connection could not be saved. Verify the token and try again.' };
  }
}

export async function saveIntegrationSettings(_: ActionState, form: FormData): Promise<ActionState> {
  const { owner, uid } = await requireMember();
  if (!owner) return { error: true, message: 'Only the studio owner can change integration settings.' };
  const group = form.get('integration');
  if (typeof group !== 'string' || !Object.hasOwn(integrationSettings, group)) return { error: true, message: 'Choose a Desk integration.' };
  const { values, problems } = integrationValues(group as IntegrationGroup, form);
  if (problems.length) return { error: true, message: 'Check the highlighted settings.', problems };
  if (!values.length) return { error: true, message: 'Enter at least one setting to save.' };
  if (group === 'resendOAuth') {
    if (resendUsesOAuth()) return { error: true, message: 'Switch sending to API key mode and deploy before changing the Resend connector.' };
    const authorizingOwner = values.find(({ field }) => field.key === 'STUDIO_RESEND_CONNECT_OWNER');
    if (authorizingOwner && authorizingOwner.value !== uid) return { error: true, message: 'Use your own Desk owner user ID.' };
  }
  if (group === 'googleCalendar') {
    const authorizingOwner = values.find(({ field }) => field.key === 'STUDIO_GOOGLE_CALENDAR_OWNER');
    if (authorizingOwner && authorizingOwner.value !== uid) return { error: true, message: 'Use your own Desk owner user ID.' };
  }
  try {
    const saved = await writeSettings(values, !['resendOAuth', 'googleCalendar', 'ownSite'].includes(group) && form.get('update-shared') === 'yes');
    if (saved.error) return { error: true, message: saved.error };
    if (saved.changedKeys?.length) {
      console.info('Studio Desk integration settings saved', { actor: uid, group, variables: saved.changedKeys });
      revalidatePath('/integrations');
    }
    return {
      error: Boolean(saved.problems?.length), problems: saved.problems,
      message: saved.saved?.length ? `Saved in Vercel · ${saved.saved.join(', ')}. A new deployment activates the changes.` : 'Check the settings below.'
    };
  } catch {
    return { error: true, message: 'Vercel settings are unavailable. Check the management connection and try again.' };
  }
}

export async function testAgentModel(): Promise<ActionState> {
  const { owner } = await requireMember();
  if (!owner) return { error: true, message: 'Only the studio owner can test the AI provider.' };
  const result = await testModelConnection();
  return result.ok ? { message: result.message } : { error: true, message: result.message };
}

export async function deployIntegrationSettings(): Promise<ActionState> {
  const { owner, uid } = await requireMember();
  if (!owner) return { error: true, message: 'Only the studio owner can deploy settings.' };
  try {
    const deployment = await deploySavedSettings();
    if (!deployment) return { error: true, message: 'Vercel could not start a deployment. Check whether a build is already running, then refresh.' };
    console.info('Studio Desk settings deployment requested', { actor: uid, deployment });
    return { message: 'Deployment started. The new settings take effect when it is ready.' };
  } catch {
    return { error: true, message: 'Vercel is unavailable. Try again once the project is reachable.' };
  }
}
