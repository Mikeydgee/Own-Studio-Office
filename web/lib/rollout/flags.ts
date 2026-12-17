import { featureIds, rolloutModes, type FeatureId, type RolloutActor, type RolloutMode } from './shared.ts';

/**
 * One server-evaluated flag per feature: STUDIO_Fnn_MODE.
 * Missing or unknown values mean off. Flags can only narrow existing access.
 */
export function flagName(feature: FeatureId): string {
  return `STUDIO_${feature}_MODE`;
}

export function featureMode(
  feature: FeatureId,
  env: Record<string, string | undefined> = process.env
): RolloutMode {
  if (!featureIds.includes(feature)) return 'off';
  const raw = env[flagName(feature)]?.trim().toLowerCase();
  return raw && (rolloutModes as readonly string[]).includes(raw) ? raw as RolloutMode : 'off';
}

export function allFeatureModes(env: Record<string, string | undefined> = process.env): Record<FeatureId, RolloutMode> {
  return Object.fromEntries(featureIds.map((id) => [id, featureMode(id, env)])) as Record<FeatureId, RolloutMode>;
}

export function pilotAllowlist(feature: FeatureId, env: Record<string, string | undefined> = process.env): Set<string> {
  const raw = env[`STUDIO_${feature}_PILOT_USERS`] ?? '';
  return new Set(raw.split(',').map((value) => value.trim()).filter(Boolean));
}

/**
 * Whether an actor may use the interactive feature now.
 * - off: nobody
 * - shadow: nobody (computation only; no writes or external effects)
 * - pilot: allowlisted owner user, or an explicitly flagged pilot actor
 * - live: any enabled, AAL2 actor who already passed the source permission check
 */
export function featureVisible(
  feature: FeatureId,
  actor: RolloutActor | null | undefined,
  env: Record<string, string | undefined> = process.env
): boolean {
  if (!actor || actor.enabled === false) return false;
  if (actor.role !== 'owner' && actor.role !== 'staff') return false;
  if (actor.aal !== 'aal2') return false;
  const mode = featureMode(feature, env);
  if (mode === 'live') return true;
  if (mode !== 'pilot') return false;
  if (actor.owner || actor.pilot) return true;
  return Boolean(actor.uid && pilotAllowlist(feature, env).has(actor.uid));
}

/** Shadow mode runs read-only computations without exposing UI actions. */
export function shadowEnabled(
  feature: FeatureId,
  env: Record<string, string | undefined> = process.env
): boolean {
  return featureMode(feature, env) === 'shadow';
}
