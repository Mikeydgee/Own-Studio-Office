import {
  addDays, calculateLinePence, isIsoDate, isIsoDateTime, londonDate,
  roundHalfUp, safeText, sha256, wholeNumber
} from './shared.ts';

export interface TimeActor {
  uid?: string;
  role?: 'owner' | 'staff' | 'client' | 'anon' | string | null;
  owner?: boolean;
  enabled?: boolean;
  aal?: string | null;
}

export interface TimeRate {
  id?: string;
  rateVersion: string;
  memberId?: string | null;
  role?: string | null;
  hourlyRatePence: number;
  effectiveFrom: string;
  effectiveTo?: string | null;
}

export interface TimeEntry {
  id?: string;
  memberId: string;
  projectId?: string | null;
  taskId?: string | null;
  stage?: string | null;
  role?: string | null;
  activity?: string | null;
  startedAt?: string | null;
  endedAt?: string | null;
  minutes?: number | null;
  version?: number;
  state?: 'running' | 'submitted' | 'confirmed' | 'superseded' | 'void' | string;
  reversesId?: string | null;
  correctionReason?: string | null;
  costPence?: number | null;
  rateVersion?: string | null;
  ratePence?: number | null;
  confirmedAt?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface TimeContext {
  entry?: TimeEntry;
  entries?: TimeEntry[];
  running?: TimeEntry[];
  rates?: TimeRate[];
  actor?: TimeActor | null;
  now?: string;
  correction?: boolean;
  reason?: string;
  requestId?: string;
}

export interface PrivateCost {
  entryId: string;
  rateVersion: string;
  ratePence: number;
  costPence: number;
  calculatedAt: string;
  immutable: true;
}

const ownerActor = (actor?: TimeActor | null) =>
  Boolean(actor && actor.enabled !== false && (actor.owner === true || actor.role === 'owner'));

const staffActor = (actor?: TimeActor | null) =>
  Boolean(actor && actor.enabled !== false && (ownerActor(actor) || actor.role === 'staff'));

const validInstant = (value: unknown): string | null =>
  typeof value === 'string' && (isIsoDateTime(value) || isIsoDate(value))
    ? (isIsoDate(value) ? `${value}T12:00:00.000Z` : value) : null;

const referenceInstant = (context: TimeContext): string =>
  validInstant(context.now) ?? new Date().toISOString();

const localDayOf = (instant: string): string => {
  try { return londonDate(instant); } catch { return instant.slice(0, 10); }
};

const dateOnly = (value: string): string => value.slice(0, 10);

/** Do not expose internal cost fields to staff or clients. */
export function visibleTimeEntry(entry: TimeEntry, actor?: TimeActor | null) {
  const base = {
    id: entry.id, memberId: entry.memberId, projectId: entry.projectId ?? null, taskId: entry.taskId ?? null,
    stage: entry.stage ?? null, role: entry.role ?? null, activity: entry.activity ?? null,
    startedAt: entry.startedAt ?? null, endedAt: entry.endedAt ?? null, minutes: entry.minutes ?? null,
    version: entry.version ?? 1, state: entry.state ?? 'submitted',
    reversesId: entry.reversesId ?? null, correctionReason: entry.correctionReason ?? null,
    confirmedAt: entry.confirmedAt ?? null
  };
  if (!ownerActor(actor)) return { ...base, privateCostVisible: false as const };
  return {
    ...base, privateCostVisible: true as const,
    costPence: entry.costPence ?? null, rateVersion: entry.rateVersion ?? null,
    ratePence: entry.ratePence ?? null
  };
}

function applicableRate(
  entry: TimeEntry, rates: TimeRate[], day: string
): TimeRate | null {
  const candidates = rates.filter((rate) => {
    if (!rate || !safeText(rate.rateVersion, 80)) return false;
    if (!wholeNumber(rate.hourlyRatePence, 1, 100_000_000)) return false;
    if (!isIsoDate(rate.effectiveFrom)) return false;
    if (rate.effectiveTo && (!isIsoDate(rate.effectiveTo) || rate.effectiveTo < rate.effectiveFrom)) return false;
    if (day < rate.effectiveFrom || (rate.effectiveTo && day > rate.effectiveTo)) return false;
    return true;
  }).filter((rate) => !rate.memberId || rate.memberId === entry.memberId);

  const own = candidates.filter((rate) => rate.memberId === entry.memberId);
  const role = entry.role ? candidates.filter((rate) => !rate.memberId && rate.role === entry.role) : [];
  const generic = candidates.filter((rate) => !rate.memberId && !rate.role || rate.role === 'default');
  const pool = own.length ? own : role.length ? role : generic;
  if (!pool.length) return null;
  return pool.slice().sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom)
    || b.rateVersion.localeCompare(a.rateVersion))[0];
}

function flagsFor(entry: Pick<TimeEntry, 'startedAt' | 'endedAt' | 'minutes'>, minutes: number) {
  const flags: string[] = [];
  if (minutes > 480) flags.push('long_session');
  if (entry.startedAt && entry.endedAt) {
    const a = validInstant(entry.startedAt);
    const b = validInstant(entry.endedAt);
    if (!a || !b) flags.push('invalid_interval');
    else if (Date.parse(b) < Date.parse(a)) flags.push('negative_interval');
    else if (localDayOf(a) !== localDayOf(b)) flags.push('crosses_midnight');
    else {
      const elapsed = Math.round((Date.parse(b) - Date.parse(a)) / 60_000);
      if (minutes > elapsed + 1) flags.push('minutes_exceed_interval');
    }
  }
  if (minutes >= 720) flags.push('forgotten_timer_review');
  return flags;
}

export interface ConfirmTimeResult {
  ok: boolean;
  outcome: 'accepted' | 'replayed' | 'conflict' | 'denied' | 'invalid' | 'unavailable';
  code?: string;
  entry?: TimeEntry;
  cost?: PrivateCost;
  superseded?: TimeEntry;
  flags?: string[];
  visible?: ReturnType<typeof visibleTimeEntry>;
  currentVersion?: number;
}

/**
 * Confirm actual minutes and freeze one immutable cost reference.
 * Pure function: validates actor, revision, effective-dated owner rate and
 * idempotent replay. Never silently accepts elapsed timer time.
 */
export function confirmTime(
  entryId: string, minutes: number, version: number, context: TimeContext = {}
): ConfirmTimeResult {
  try {
    if (!safeText(entryId, 80) || !wholeNumber(version, 1) || !Number.isInteger(minutes)
      || minutes < 1 || minutes > 24 * 60) {
      return { ok: false, outcome: 'invalid', code: 'invalid_input' };
    }
    const actor = context.actor;
    if (!staffActor(actor)) return { ok: false, outcome: 'denied', code: 'denied' };
    const supplied = context.entry;
    const entry: TimeEntry | null = supplied ?? (context.requestId
      ? { id: entryId, memberId: actor!.uid ?? '', version: 1, state: 'submitted' } : null);
    if (!entry || !safeText(entry.memberId, 80)) return { ok: false, outcome: 'invalid', code: 'entry_required' };
    const actorId = actor!.uid ?? '';
    if (!ownerActor(actor) && entry.memberId !== actorId) {
      return { ok: false, outcome: 'denied', code: 'own_time_only' };
    }
    const currentVersion = wholeNumber(entry.version, 1) ?? 1;
    if (currentVersion !== version) {
      return { ok: false, outcome: 'conflict', code: 'stale_version', currentVersion,
        entry: visibleTimeEntry(entry, actor) as unknown as TimeEntry };
    }
    if (entry.state === 'void' || entry.state === 'superseded') {
      return { ok: false, outcome: 'conflict', code: 'entry_closed', currentVersion };
    }
    const now = referenceInstant(context);
    const confirmed = entry.state === 'confirmed' && entry.costPence != null && entry.minutes === minutes;
    if (confirmed && !context.correction) {
      const replayCost: PrivateCost | null = ownerActor(actor) && entry.costPence != null && entry.rateVersion && entry.ratePence != null
        ? { entryId, rateVersion: entry.rateVersion, ratePence: entry.ratePence, costPence: entry.costPence,
            calculatedAt: entry.confirmedAt ?? now, immutable: true } : null;
      const visible = visibleTimeEntry(entry, actor);
      return {
        ok: true, outcome: 'replayed',
        entry: ownerActor(actor) ? entry : visible as unknown as TimeEntry,
        ...(replayCost ? { cost: replayCost } : {}),
        flags: flagsFor(entry, minutes), visible
      };
    }
    if (entry.state === 'confirmed' && !context.correction) {
      return { ok: false, outcome: 'conflict', code: 'already_confirmed', currentVersion,
        entry: visibleTimeEntry(entry, actor) as unknown as TimeEntry };
    }
    const correctionReason = safeText(context.reason ?? entry.correctionReason, 300);
    if (entry.state === 'confirmed' && context.correction && (!context.reason || !correctionReason)) {
      return { ok: false, outcome: 'invalid', code: 'correction_reason_required', currentVersion };
    }

    const rates = Array.isArray(context.rates) ? context.rates : [];
    const rateDay = localDayOf(validInstant(entry.startedAt) ?? validInstant(entry.endedAt) ?? now);
    const rate = applicableRate(entry, rates, rateDay);
    if (!rate) {
      return { ok: false, outcome: 'conflict', code: 'missing_rate', currentVersion,
        entry: visibleTimeEntry(entry, actor) as unknown as TimeEntry };
    }
    const costPence = calculateLinePence({ method: 'minutes', minutes, hourlyRatePence: rate.hourlyRatePence });
    const flags = flagsFor(entry, minutes);
    const nextVersion = currentVersion + 1;
    const cost: PrivateCost = {
      entryId, rateVersion: rate.rateVersion, ratePence: rate.hourlyRatePence,
      costPence, calculatedAt: now, immutable: true
    };
    const nextEntry: TimeEntry = {
      ...entry, id: entry.id ?? entryId, memberId: entry.memberId, minutes, version: nextVersion,
      state: 'confirmed', costPence, rateVersion: rate.rateVersion, ratePence: rate.hourlyRatePence,
      confirmedAt: now, updatedAt: now,
      ...(context.correction ? { correctionReason } : {})
    };
    let superseded: TimeEntry | undefined;
    if (context.correction) {
      const previous = (context.entries ?? []).find((item) => item.id === entryId)
        ?? (entry.state === 'confirmed' ? entry : undefined);
      if (previous && previous.state === 'confirmed') {
        superseded = { ...previous, state: 'superseded', version: (previous.version ?? 1) + 1, updatedAt: now };
      }
      nextEntry.reversesId = entryId;
    }
    const visible = visibleTimeEntry(nextEntry, actor);
    const publicEntry = ownerActor(actor) ? nextEntry : visible as unknown as TimeEntry;
    const publicSuperseded = superseded && ownerActor(actor) ? superseded
      : superseded ? visibleTimeEntry(superseded, actor) as unknown as TimeEntry : undefined;
    return {
      ok: true, outcome: 'accepted', entry: publicEntry,
      ...(ownerActor(actor) ? { cost } : {}),
      flags, visible,
      ...(publicSuperseded ? { superseded: publicSuperseded } : {})
    };
  } catch {
    return { ok: false, outcome: 'invalid', code: 'invalid_input' };
  }
}

export interface StartTimerContext {
  running?: TimeEntry[];
  entries?: TimeEntry[];
  actor?: TimeActor | null;
  now?: string;
}

export function startTimer(
  memberId: string, projectId: string | null, taskId: string | null, context: StartTimerContext = {}
) {
  try {
    if (!safeText(memberId, 80)) return { ok: false as const, code: 'invalid_member', timer: null };
    const actor = context.actor;
    if (actor && !staffActor(actor)) return { ok: false as const, code: 'denied', timer: null };
    if (actor && !ownerActor(actor) && actor.uid && actor.uid !== memberId) {
      return { ok: false as const, code: 'own_timer_only', timer: null };
    }
    const now = validInstant(context.now) ?? new Date().toISOString();
    const running = [...(context.running ?? []), ...(context.entries ?? [])]
      .filter((entry) => entry.memberId === memberId && entry.state === 'running'
        && (!entry.minutes || entry.minutes === 0))
      .sort((a, b) => String(b.startedAt ?? '').localeCompare(String(a.startedAt ?? '')));
    if (running.length > 0) {
      const prior = running[0];
      const started = validInstant(prior.startedAt);
      const flags: string[] = ['stop_prior_required'];
      if (started && Date.parse(now) - Date.parse(started) > 4 * 60 * 60_000) flags.push('forgotten_timer');
      return {
        ok: false as const, code: 'stop_prior_required', requiresStopPrior: true,
        priorTimer: prior, flags, timer: null
      };
    }
    const timer: TimeEntry = {
      id: `draft-${sha256({ memberId, projectId, taskId, now }).slice(0, 16)}`,
      memberId, projectId, taskId, startedAt: now, endedAt: null, minutes: null,
      version: 1, state: 'running', createdAt: now, updatedAt: now
    };
    return { ok: true as const, timer, requiresStopPrior: false, autoSubmitted: false as const };
  } catch {
    return { ok: false as const, code: 'invalid_input', timer: null };
  }
}

export interface WeeklyReviewContext {
  entries?: TimeEntry[];
  activities?: Array<{ id?: string; taskId?: string | null; projectId?: string | null; title?: string; detail?: string; at?: string }>;
  actor?: TimeActor | null;
  now?: string;
}

export function weeklyReview(memberId: string, weekStart: string, context: WeeklyReviewContext = {}) {
  try {
    if (!safeText(memberId, 80) || !isIsoDate(weekStart)) {
      return { ok: false as const, code: 'invalid_input', entries: [], suggestedTasks: [], totalMinutes: 0 };
    }
    const actor = context.actor;
    if (actor && !staffActor(actor)) return { ok: false as const, code: 'denied', entries: [], suggestedTasks: [], totalMinutes: 0 };
    if (actor && !ownerActor(actor) && actor.uid && actor.uid !== memberId) {
      return { ok: false as const, code: 'own_time_only', entries: [], suggestedTasks: [], totalMinutes: 0 };
    }
    const weekEnd = addDays(weekStart, 6);
    const entries = (context.entries ?? []).filter((entry) => {
      if (entry.memberId !== memberId) return false;
      if (entry.state === 'running' || entry.state === 'superseded' || entry.state === 'void') return false;
      const day = localDayOf(validInstant(entry.startedAt) ?? validInstant(entry.endedAt) ?? entry.confirmedAt ?? '');
      return day >= weekStart && day <= weekEnd;
    }).map((entry) => visibleTimeEntry(entry, actor));
    const suggestedTasks = (context.activities ?? []).filter((activity) => {
      const day = localDayOf(validInstant(activity.at) ?? '');
      return day >= weekStart && day <= weekEnd && Boolean(activity.taskId || activity.projectId);
    }).map((activity) => ({
      taskId: activity.taskId ?? null, projectId: activity.projectId ?? null,
      title: safeText(activity.title, 160) ?? safeText(activity.detail, 160) ?? 'Project activity',
      suggestedMinutes: null as number | null, autoConfirmed: false as const,
      evidenceRef: activity.id ?? null
    }));
    const totalMinutes = entries.reduce((sum, entry) => sum + (entry.minutes ?? 0), 0);
    return {
      ok: true as const, memberId, weekStart, weekEnd, entries, suggestedTasks,
      totalMinutes, requiresConfirmation: true as const, autoBilled: false as const
    };
  } catch {
    return { ok: false as const, code: 'invalid_input', entries: [], suggestedTasks: [], totalMinutes: 0 };
  }
}

export interface EffortPlan {
  projectId: string;
  stage: string;
  role: string;
  remainingMinutes: number | null;
  baseMinutes?: number | null;
  unapprovedMinutes?: number | null;
  asOf?: string | null;
}

export interface RemainingEffortContext {
  plans?: EffortPlan[];
  now?: string;
  maxStaleDays?: number;
}

export function remainingEffort(projectId: string, asOf: string, context: RemainingEffortContext = {}) {
  try {
    if (!safeText(projectId, 80) || !isIsoDate(asOf)) {
      return { ok: false as const, code: 'invalid_input', stages: [], unknownRoles: [], stale: false };
    }
    const nowInstant = validInstant(context.now) ?? new Date().toISOString();
    const nowDay = localDayOf(nowInstant);
    const maxStaleDays = wholeNumber(context.maxStaleDays, 1, 90) ?? 7;
    const plans = (context.plans ?? []).filter((plan) => plan.projectId === projectId).map((plan) => {
      const missing = plan.remainingMinutes === null || plan.remainingMinutes === undefined
        || !Number.isSafeInteger(plan.remainingMinutes) || plan.remainingMinutes < 0;
      const remaining = missing ? null : plan.remainingMinutes!;
      const unapproved = remaining !== null && plan.unapprovedMinutes != null && Number.isSafeInteger(plan.unapprovedMinutes)
        ? Math.max(0, Math.min(remaining, plan.unapprovedMinutes)) : 0;
      const base = remaining === null ? null : plan.baseMinutes != null && Number.isSafeInteger(plan.baseMinutes)
        ? Math.max(0, Math.min(remaining, plan.baseMinutes)) : Math.max(0, remaining - unapproved);
      const day = plan.asOf && isIsoDate(plan.asOf.slice(0, 10)) ? plan.asOf.slice(0, 10) : null;
      const stale = !day || day < addDays(nowDay, -maxStaleDays);
      return {
        projectId: plan.projectId, stage: safeText(plan.stage, 120) ?? 'Unassigned', role: safeText(plan.role, 80) ?? 'Unassigned',
        remainingMinutes: remaining, baseMinutes: base, unapprovedMinutes: unapproved,
        unknown: missing || stale, missing: missing, stale, asOf: day,
        staleDays: day ? Math.max(0, Math.round((Date.parse(`${nowDay}T12:00:00Z`) - Date.parse(`${day}T12:00:00Z`)) / 86_400_000)) : null
      };
    });
    const unknownRoles = plans.filter((plan) => plan.missing || plan.stale)
      .map((plan) => `${plan.stage}:${plan.role}`);
    const totalRemainingMinutes = plans.reduce((sum, plan) => sum + (plan.remainingMinutes ?? 0), 0);
    const totalBaseMinutes = plans.reduce((sum, plan) => sum + (plan.baseMinutes ?? 0), 0);
    const totalUnapprovedMinutes = plans.reduce((sum, plan) => sum + (plan.unapprovedMinutes ?? 0), 0);
    return {
      ok: true as const, projectId, asOf, stages: plans, totalRemainingMinutes,
      totalBaseMinutes, totalUnapprovedMinutes, unknownRoles, stale: plans.some((plan) => plan.stale),
      complete: plans.length > 0 && unknownRoles.length === 0
    };
  } catch {
    return { ok: false as const, code: 'invalid_input', stages: [], unknownRoles: [], stale: false };
  }
}

/** Validate an owner-only internal rate row before storage. */
export function validateInternalRate(rate: TimeRate) {
  if (!rate || !safeText(rate.rateVersion, 80) || !wholeNumber(rate.hourlyRatePence, 1, 100_000_000)
    || !isIsoDate(rate.effectiveFrom) || (rate.effectiveTo != null && (!isIsoDate(rate.effectiveTo) || rate.effectiveTo < rate.effectiveFrom))) {
    return { ok: false as const, code: 'invalid_rate' };
  }
  return { ok: true as const, rate: { ...rate, effectiveTo: rate.effectiveTo ?? null } };
}
