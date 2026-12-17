import {
  addDays, isIsoDate, isIsoDateTime, londonDate, londonParts, londonWallTimeToUtc,
  roundHalfUp, safeText, sha256, weekStartMonday, uniqueBy
} from './shared.ts';

export interface CapacityRule {
  id?: string;
  memberId: string;
  weekday?: number | null; // 0 Sunday ... 6 Saturday
  workingDays?: number[];
  weeklyMinutes?: number | null;
  startMinute?: number;
  endMinute?: number;
  minutes?: number | null;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  skills?: string[];
  reserveBps?: number;
  reserveMinutes?: number | null;
  leaveMinutes?: number;
  travelMinutes?: number;
  adminMinutes?: number;
  contingencyMinutes?: number;
}

export interface CapacityBlock {
  id?: string;
  origin: 'calendar' | 'leave' | 'travel' | 'admin' | 'booking' | 'project' | 'manual' | 'meeting' | string;
  externalId?: string | null;
  receiptId?: string | null;
  bookingId?: string | null;
  memberId: string;
  startsAt: string;
  endsAt: string;
  projectRef?: string | null;
  effortRef?: string | null;
  title?: string | null; // Deliberately omitted from output (private calendars)
}

export interface BookingBlock {
  id: string;
  memberId: string;
  startsAt: string;
  endsAt: string;
  projectRef?: string | null;
  effortRef?: string | null;
}

export interface Allocation {
  id?: string;
  scenarioId?: string | null;
  effortRef?: string | null;
  memberId: string;
  day?: string | null;
  startsAt?: string | null;
  endsAt?: string | null;
  minutes: number;
  projectId?: string | null;
  stage?: string | null;
  state: 'confirmed' | 'tentative' | 'planned' | 'expired' | string;
  expiresAt?: string | null;
}

export interface EffortVersion {
  id?: string;
  ref?: string;
  projectId: string;
  stage: string;
  role?: string | null;
  skill?: string | null;
  minutes: number;
  dependencies?: string[];
  dueDate?: string | null;
  dueOn?: string | null;
  earliestMaterialDate?: string | null;
  fixedVisitAt?: string | null;
}

export interface CapacityContext {
  rules?: CapacityRule[];
  blocks?: CapacityBlock[];
  bookings?: BookingBlock[];
  allocations?: Allocation[];
  now?: string;
  calendarFreshness?: { checkedAt?: string | null; maxAgeMinutes?: number } | null;
  freshness?: { checkedAt?: string | null; maxAgeMinutes?: number } | null;
  staleAfterMinutes?: number;
  requestedMinutes?: number;
}

export interface CapacitySlot {
  memberId: string;
  day: string;
  startsAt: string;
  endsAt: string;
  workingMinutes: number;
  blockedMinutes: number;
  reservedMinutes: number;
  committedMinutes: number;
  plannedMinutes: number;
  freeMinutes: number;
  provisional: boolean;
}

export interface Overload {
  memberId?: string | null;
  day?: string | null;
  overMinutes: number;
  reason: string;
  effortRef?: string | null;
  requiresConfirmation: true;
}

interface MemberDay {
  memberId: string;
  day: string;
  weekday: number;
  workingMinutes: number;
  startMinute: number;
  endMinute: number;
  skills: string[];
  reserveBps: number;
  reserveMinutes: number;
  blockedMinutes: number;
  committedMinutes: number;
  plannedMinutes: number;
  freeMinutes: number;
  provisional: boolean;
  bookedEffortMinutes: Map<string, number>;
  calendarEntry: string | null;
}

const weekdayIndex = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();
const toDay = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  if (isIsoDate(value)) return value;
  if (isIsoDateTime(value)) {
    try { return londonDate(value); } catch { return null; }
  }
  return null;
};
const minuteOfDay = (iso: string): number | null => {
  try {
    const parts = londonParts(iso);
    return parts.hour * 60 + parts.minute + parts.second / 60;
  } catch { return null; }
};

function ruleForDay(rules: CapacityRule[], memberId: string, day: string, weekday: number) {
  const effective = rules.filter((rule) => rule && rule.memberId === memberId
    && (!rule.effectiveFrom || rule.effectiveFrom <= day)
    && (!rule.effectiveTo || rule.effectiveTo >= day));
  const exact = effective.find((rule) => rule.weekday === weekday);
  if (exact) {
    const startMinute = Number.isInteger(exact.startMinute) ? exact.startMinute! : 540;
    const endMinute = Number.isInteger(exact.endMinute) ? exact.endMinute! : 1020;
    const workingMinutes = Number.isInteger(exact.minutes) && exact.minutes! > 0
      ? exact.minutes! : Math.max(0, endMinute - startMinute);
    return { rule: exact, workingMinutes, startMinute, endMinute };
  }
  const weekly = effective.find((rule) => rule.weekday == null && (rule.weeklyMinutes != null || (rule.workingDays?.length ?? 0) > 0));
  if (weekly) {
    const workingDays = weekly.workingDays?.length ? weekly.workingDays : [1, 2, 3, 4, 5];
    if (!workingDays.includes(weekday)) return null;
    const total = Number.isInteger(weekly.weeklyMinutes) && weekly.weeklyMinutes! > 0
      ? weekly.weeklyMinutes! : Math.max(0, (weekly.endMinute ?? 1020) - (weekly.startMinute ?? 540)) * workingDays.length;
    const perDay = roundHalfUp(total / workingDays.length);
    const startMinute = Number.isInteger(weekly.startMinute) ? weekly.startMinute! : 540;
    const endMinute = startMinute + Math.min(1440 - startMinute, perDay);
    return { rule: weekly, workingMinutes: perDay, startMinute, endMinute };
  }
  return null;
}

function clippedInterval(block: { startsAt: string; endsAt: string }, day: string, windowStart: number, windowEnd: number) {
  const startDay = toDay(block.startsAt);
  const endDay = toDay(block.endsAt);
  if (!startDay || !endDay || day < startDay || day > endDay) return null;
  const start = Date.parse(block.startsAt);
  const end = Date.parse(block.endsAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  let from = 0;
  let to = 1440;
  if (day === startDay) from = minuteOfDay(block.startsAt) ?? 0;
  if (day === endDay) to = minuteOfDay(block.endsAt) ?? 1440;
  const clippedStart = Math.max(windowStart, from);
  const clippedEnd = Math.min(windowEnd, to);
  if (clippedEnd <= clippedStart) return null;
  return { start: clippedStart, end: clippedEnd, minutes: clippedEnd - clippedStart };
}

function unionMinutes(intervals: Array<{ start: number; end: number }>): number {
  if (!intervals.length) return 0;
  const sorted = [...intervals].sort((a, b) => a.start - b.start || a.end - b.end);
  let total = 0;
  let curStart = sorted[0].start;
  let curEnd = sorted[0].end;
  for (let i = 1; i < sorted.length; i += 1) {
    const next = sorted[i];
    if (next.start <= curEnd) curEnd = Math.max(curEnd, next.end);
    else { total += curEnd - curStart; curStart = next.start; curEnd = next.end; }
  }
  total += curEnd - curStart;
  return Math.max(0, total);
}

function allocationMinutes(allocation: Allocation): number {
  if (Number.isFinite(allocation.minutes) && allocation.minutes > 0) return Math.round(allocation.minutes);
  if (allocation.startsAt && allocation.endsAt) {
    const start = Date.parse(allocation.startsAt);
    const end = Date.parse(allocation.endsAt);
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) return Math.round((end - start) / 60_000);
  }
  return 0;
}

/**
 * Plan 13 weeks of studio capacity from rules, confirmed blocks and allocations.
 * Never moves an existing client appointment; reports provisional capacity when
 * calendar evidence is stale and leaves work beyond the horizon unfinished.
 */
export function planCapacity(
  windowStart: string, effortVersions: EffortVersion[], scenario: string | { id?: string; includeTentative?: boolean } = 'confirmed',
  context: CapacityContext = {}
) {
  try {
    const rawStartDay = toDay(windowStart);
    if (!rawStartDay) return { ok: false as const, code: 'invalid_window_start', slots: [], allocations: [], overloads: [] };
    const start = weekStartMonday(rawStartDay);
    const end = addDays(start, 90);
    const days = Array.from({ length: 91 }, (_, index) => addDays(start, index));
    const now = isIsoDateTime(context.now) ? context.now! : (context.now && isIsoDate(context.now) ? `${context.now}T12:00:00.000Z` : new Date().toISOString());
    const scenarioObj = typeof scenario === 'string' ? { id: scenario, includeTentative: scenario === 'what-if' || scenario === 'whatif' || scenario === 'scenario' } : scenario;
    const includeTentative = scenarioObj.includeTentative === true;
    const scenarioId = scenarioObj.id ?? 'confirmed';
    const freshness = context.calendarFreshness ?? context.freshness ?? null;
    const maxAgeMinutes = Number.isInteger(freshness?.maxAgeMinutes) && freshness!.maxAgeMinutes! > 0
      ? freshness!.maxAgeMinutes! : (Number.isInteger(context.staleAfterMinutes) && context.staleAfterMinutes! > 0 ? context.staleAfterMinutes! : 60);
    const checkedAt = freshness?.checkedAt && isIsoDateTime(freshness.checkedAt) ? freshness.checkedAt : null;
    const staleCalendar = !checkedAt || (Date.parse(now) - Date.parse(checkedAt) > maxAgeMinutes * 60_000);
    const provisional = staleCalendar;

    const rules = (context.rules ?? []).filter((rule) => safeText(rule?.memberId, 120));
    const blocks = (context.blocks ?? []).filter((block) => safeText(block?.memberId, 120)
      && isIsoDateTime(block.startsAt) && isIsoDateTime(block.endsAt));
    const bookings = (context.bookings ?? []).filter((booking) => safeText(booking?.memberId, 120)
      && isIsoDateTime(booking.startsAt) && isIsoDateTime(booking.endsAt));
    const allocations = (context.allocations ?? []).filter((allocation) => safeText(allocation?.memberId, 120));
    const efforts = (effortVersions ?? []).filter((effort) => safeText(effort?.projectId, 120) || safeText(effort?.ref, 120));

    const memberIds = uniqueBy([
      ...rules.map((rule) => rule.memberId),
      ...blocks.map((block) => block.memberId),
      ...bookings.map((booking) => booking.memberId),
      ...allocations.map((allocation) => allocation.memberId)
    ], (id) => id).sort();
    const grid = new Map<string, MemberDay>();
    const keyOf = (memberId: string, day: string) => `${memberId}|${day}`;

    for (const memberId of memberIds) {
      for (const day of days) {
        const weekday = weekdayIndex(day);
        const ruleInfo = ruleForDay(rules, memberId, day, weekday);
        const base: MemberDay = {
          memberId, day, weekday,
          workingMinutes: ruleInfo?.workingMinutes ?? 0,
          startMinute: ruleInfo?.startMinute ?? 540,
          endMinute: ruleInfo?.endMinute ?? 1020,
          skills: ruleInfo?.rule.skills ?? [],
          reserveBps: Number.isInteger(ruleInfo?.rule.reserveBps) && ruleInfo!.rule.reserveBps! >= 0 && ruleInfo!.rule.reserveBps! <= 10_000
            ? ruleInfo!.rule.reserveBps! : 0,
          reserveMinutes: 0, blockedMinutes: 0, committedMinutes: 0, plannedMinutes: 0, freeMinutes: 0,
          provisional, bookedEffortMinutes: new Map(), calendarEntry: null
        };
        grid.set(keyOf(memberId, day), base);
      }
    }

    // Add recurring unavailable minutes from weekly/per-day rules, clipped to the working window.
    for (const memberId of memberIds) {
      for (const day of days) {
        const cell = grid.get(keyOf(memberId, day))!;
        if (cell.workingMinutes <= 0) continue;
        const ruleInfo = ruleForDay(rules, memberId, day, cell.weekday);
        if (!ruleInfo) continue;
        const rule = ruleInfo.rule;
        const weeklyRecurring = (rule.adminMinutes ?? 0) + (rule.travelMinutes ?? 0)
          + (rule.contingencyMinutes ?? 0) + (rule.leaveMinutes ?? 0);
        const dayCount = rule.weekday == null
          ? Math.max(1, (rule.workingDays?.length || 5)) : 1;
        const recurringDay = Number.isInteger(weeklyRecurring) && weeklyRecurring > 0
          ? roundHalfUp(weeklyRecurring / dayCount) : 0;
        const reserve = Number.isInteger(rule.reserveMinutes) && rule.reserveMinutes! >= 0
          ? Math.min(cell.workingMinutes, rule.reserveMinutes!)
          : roundHalfUp((cell.workingMinutes * cell.reserveBps) / 10_000);
        cell.reserveMinutes = Math.max(0, Math.min(cell.workingMinutes, reserve + Math.max(0, recurringDay)));

        const unavailable: Array<{ start: number; end: number }> = [];
        for (const block of blocks) {
          if (block.memberId !== memberId) continue;
          // Studio bookings already represented in the calendar are counted once.
          if (block.origin === 'calendar' && block.bookingId && bookings.some((booking) => booking.id === block.bookingId)) continue;
          if (block.origin === 'calendar' && block.externalId && bookings.some((booking) => booking.id === block.externalId)) continue;
          if (block.origin === 'calendar' && block.receiptId && bookings.some((booking) => booking.id === block.receiptId)) continue;
          const interval = clippedInterval(block, day, cell.startMinute, cell.endMinute);
          if (!interval) continue;
          unavailable.push({ start: interval.start, end: interval.end });
          if (block.origin === 'calendar') cell.calendarEntry = block.externalId ?? block.receiptId ?? block.id ?? 'calendar';
          if (block.effortRef) {
            const current = cell.bookedEffortMinutes.get(block.effortRef) ?? 0;
            cell.bookedEffortMinutes.set(block.effortRef, current + interval.minutes);
          }
        }
        for (const booking of bookings) {
          if (booking.memberId !== memberId) continue;
          // A calendar block that names this booking replaces the duplicate.
          if (blocks.some((block) => block.memberId === memberId && (block.origin === 'calendar' || block.origin === 'booking')
            && (block.bookingId === booking.id || block.externalId === booking.id || block.receiptId === booking.id))) continue;
          const interval = clippedInterval(booking, day, cell.startMinute, cell.endMinute);
          if (!interval) continue;
          unavailable.push({ start: interval.start, end: interval.end });
          if (booking.effortRef) {
            const current = cell.bookedEffortMinutes.get(booking.effortRef) ?? 0;
            cell.bookedEffortMinutes.set(booking.effortRef, current + interval.minutes);
          }
        }
        if (cell.reserveMinutes > 0) {
          // Reserve is held back before committed work is deducted.
        }
        cell.blockedMinutes = Math.min(cell.workingMinutes, unionMinutes(unavailable));
        cell.freeMinutes = Math.max(0, cell.workingMinutes - cell.blockedMinutes - cell.reserveMinutes);
      }
    }

    const overloads: Overload[] = [];
    const expiredHolds: string[] = [];
    const competingHoldKeys = new Map<string, string[]>();
    const validAllocations = allocations.filter((allocation) => {
      if (allocation.state === 'tentative' && allocation.expiresAt) {
        if (!isIsoDateTime(allocation.expiresAt) || Date.parse(allocation.expiresAt) <= Date.parse(now)) {
          expiredHolds.push(allocation.id ?? allocation.effortRef ?? 'tentative');
          return false;
        }
      }
      return true;
    });

    for (const allocation of validAllocations) {
      const memberId = allocation.memberId;
      if (!grid.has(keyOf(memberId, start))) continue;
      const minutes = allocationMinutes(allocation);
      if (minutes <= 0) continue;
      const day = toDay(allocation.day) ?? toDay(allocation.startsAt);
      if (!day || day < start || day > end) continue;
      const cell = grid.get(keyOf(memberId, day));
      if (!cell) continue;
      const isConfirmed = allocation.state === 'confirmed' || allocation.state === 'booked';
      const isTentative = allocation.state === 'tentative';
      if (isTentative && !includeTentative) continue;
      if (!isConfirmed && !isTentative) continue;
      if (isTentative) {
        const holdKey = `${memberId}|${day}|${allocation.startsAt ?? ''}`;
        const list = competingHoldKeys.get(holdKey) ?? [];
        if (allocation.effortRef && !list.includes(allocation.effortRef)) list.push(allocation.effortRef);
        competingHoldKeys.set(holdKey, list);
      }
      cell.committedMinutes += minutes;
      if (allocation.effortRef) {
        const current = cell.bookedEffortMinutes.get(allocation.effortRef) ?? 0;
        cell.bookedEffortMinutes.set(allocation.effortRef, current + minutes);
      }
      const baseFree = Math.max(0, cell.workingMinutes - cell.blockedMinutes - cell.reserveMinutes);
      if (cell.committedMinutes > baseFree) {
        overloads.push({
          memberId, day, overMinutes: cell.committedMinutes - baseFree,
          reason: isTentative ? 'tentative_hold_exceeds_capacity' : 'committed_work_exceeds_capacity',
          effortRef: allocation.effortRef ?? null, requiresConfirmation: true
        });
      }
    }

    const competingHolds: Array<{ memberId: string; day: string; effortRefs: string[] }> = [];
    for (const [key, refs] of competingHoldKeys) {
      if (refs.length >= 2) {
        const [memberId, day] = key.split('|');
        competingHolds.push({ memberId, day, effortRefs: refs });
        overloads.push({ memberId, day, overMinutes: 0, reason: 'competing_tentative_holds',
          effortRef: refs[0], requiresConfirmation: true });
      }
    }

    // Recompute free capacity after committed allocations.
    for (const cell of grid.values()) {
      cell.freeMinutes = Math.max(0, cell.workingMinutes - cell.blockedMinutes - cell.reserveMinutes - cell.committedMinutes);
    }

    const effortKey = (effort: EffortVersion) => effort.ref ?? effort.id ?? `${effort.projectId}:${effort.stage}`;
    const effortMap = new Map<string, EffortVersion>();
    for (const effort of efforts) {
      const key = effortKey(effort);
      if (!effortMap.has(key)) effortMap.set(key, effort);
    }
    // Reduce unscheduled balances by already-booked project work/allocation evidence.
    const consumedByEffort = new Map<string, number>();
    for (const cell of grid.values()) {
      for (const [ref, minutes] of cell.bookedEffortMinutes) {
        if (!effortMap.has(ref)) continue;
        const totalBooked = consumedByEffort.get(ref) ?? 0;
        consumedByEffort.set(ref, totalBooked + minutes);
      }
    }
    const remainingByEffort = new Map<string, number>();
    for (const [key, effort] of effortMap) {
      const total = Number.isSafeInteger(effort.minutes) && effort.minutes >= 0 ? effort.minutes : 0;
      const consumed = consumedByEffort.get(key) ?? 0;
      remainingByEffort.set(key, Math.max(0, total - consumed));
    }

    // Topological order: dependencies first, then due date, then deterministic id.
    const deps = new Map<string, string[]>();
    for (const [key, effort] of effortMap) {
      deps.set(key, (effort.dependencies ?? []).filter((dep) => effortMap.has(dep)));
    }
    const ordered: string[] = [];
    const visiting = new Set<string>(); const visited = new Set<string>();
    const visit = (key: string): boolean => {
      if (visited.has(key)) return true;
      if (visiting.has(key)) return false;
      visiting.add(key);
      for (const dep of deps.get(key) ?? []) if (!visit(dep)) { visiting.delete(key); return false; }
      visiting.delete(key); visited.add(key); ordered.push(key); return true;
    };
    const keysByPriority = [...effortMap.keys()].sort((a, b) => {
      const ea = effortMap.get(a)!; const eb = effortMap.get(b)!;
      const da = ea.dueDate ?? ea.dueOn ?? '9999-12-31';
      const db = eb.dueDate ?? eb.dueOn ?? '9999-12-31';
      return da.localeCompare(db) || a.localeCompare(b);
    });
    for (const key of keysByPriority) {
      if (!visit(key)) {
        overloads.push({ memberId: null, day: null, overMinutes: 0, reason: 'dependency_cycle', effortRef: key, requiresConfirmation: true });
      }
    }

    const generated: Array<Allocation & { startsAt: string; endsAt: string; day: string; state: 'planned'; id: string }> = [];
    const lastDayByEffort = new Map<string, string>();
    const unfinished: Array<{ effortRef: string; projectId: string; stage: string; remainingMinutes: number; reason: string }> = [];
    const memberSkillMatches = (memberId: string, skill: string | null | undefined) => {
      if (!skill) return true;
      const wanted = skill.toLowerCase();
      const memberSkills = new Set<string>();
      for (const day of days) {
        const cell = grid.get(keyOf(memberId, day));
        if (cell) for (const item of cell.skills) memberSkills.add(item.toLowerCase());
      }
      return memberSkills.size === 0 || memberSkills.has(wanted);
    };

    for (const key of ordered) {
      const effort = effortMap.get(key)!;
      let remaining = remainingByEffort.get(key) ?? 0;
      if (remaining <= 0) continue;
      const dependencyLast = (effort.dependencies ?? []).map((dep) => lastDayByEffort.get(dep)).filter((day): day is string => Boolean(day)).sort().pop();
      let earliest = start;
      const material = toDay(effort.earliestMaterialDate);
      if (material && material > earliest) earliest = material;
      if (dependencyLast) {
        const afterDep = addDays(dependencyLast, 1);
        if (afterDep > earliest) earliest = afterDep;
      }
      const fixedDay = toDay(effort.fixedVisitAt);
      const role = effort.skill ?? effort.role ?? null;
      const eligibleMembers = memberIds.filter((memberId) => memberSkillMatches(memberId, role));
      if (fixedDay) {
        if (fixedDay < start || fixedDay > end) {
          unfinished.push({ effortRef: key, projectId: effort.projectId, stage: effort.stage,
            remainingMinutes: remaining, reason: 'fixed_visit_outside_horizon' });
          overloads.push({ memberId: null, day: fixedDay, overMinutes: remaining, reason: 'fixed_visit_outside_horizon',
            effortRef: key, requiresConfirmation: true });
          continue;
        }
        for (const memberId of eligibleMembers) {
          if (remaining <= 0) break;
          const cell = grid.get(keyOf(memberId, fixedDay));
          if (!cell || cell.freeMinutes <= 0) continue;
          const take = Math.min(remaining, cell.freeMinutes);
          const offset = cell.workingMinutes - cell.freeMinutes;
          const startAbsolute = cell.startMinute + Math.max(0, offset);
          const startHour = Math.floor(startAbsolute / 60); const startMin = startAbsolute % 60;
          const endAbsolute = startAbsolute + take;
          const endHour = Math.floor(endAbsolute / 60); const endMin = endAbsolute % 60;
          const startsAt = londonWallTimeToUtc(fixedDay, Math.min(23, startHour), startMin);
          const endsAt = endAbsolute >= 1440
            ? `${addDays(fixedDay, 1)}T00:00:00.000Z`
            : londonWallTimeToUtc(fixedDay, endHour, endMin);
          generated.push({
            id: `alloc-${sha256({ scenarioId, key, memberId, day: fixedDay, take, n: generated.length }).slice(0, 24)}`,
            scenarioId, effortRef: key, memberId, day: fixedDay, startsAt, endsAt, minutes: take,
            projectId: effort.projectId, stage: effort.stage, state: 'planned'
          });
          cell.plannedMinutes += take; cell.freeMinutes -= take;
          remaining -= take; lastDayByEffort.set(key, fixedDay);
        }
        if (remaining > 0) {
          unfinished.push({ effortRef: key, projectId: effort.projectId, stage: effort.stage,
            remainingMinutes: remaining, reason: 'fixed_visit_conflict' });
          overloads.push({ memberId: null, day: fixedDay, overMinutes: remaining, reason: 'fixed_visit_conflict',
            effortRef: key, requiresConfirmation: true });
        }
        continue;
      }

      for (let index = 0; index < days.length && remaining > 0; index += 1) {
        const day = days[index];
        if (day < earliest) continue;
        for (const memberId of eligibleMembers) {
          if (remaining <= 0) break;
          const cell = grid.get(keyOf(memberId, day));
          if (!cell || cell.freeMinutes <= 0) continue;
          const take = Math.min(remaining, cell.freeMinutes);
          const offset = cell.workingMinutes - cell.freeMinutes;
          const startAbsolute = cell.startMinute + Math.max(0, offset);
          const startHour = Math.floor(startAbsolute / 60); const startMin = startAbsolute % 60;
          const endAbsolute = startAbsolute + take;
          const endHour = Math.floor(endAbsolute / 60); const endMin = endAbsolute % 60;
          const startsAt = londonWallTimeToUtc(day, Math.min(23, startHour), startMin);
          const endsAt = endAbsolute >= 1440
            ? `${addDays(day, 1)}T00:00:00.000Z`
            : londonWallTimeToUtc(day, endHour, endMin);
          generated.push({
            id: `alloc-${sha256({ scenarioId, key, memberId, day, take, n: generated.length }).slice(0, 24)}`,
            scenarioId, effortRef: key, memberId, day, startsAt, endsAt, minutes: take,
            projectId: effort.projectId, stage: effort.stage, state: 'planned'
          });
          cell.plannedMinutes += take; cell.freeMinutes -= take;
          remaining -= take; lastDayByEffort.set(key, day);
        }
      }
      if (remaining > 0) {
        unfinished.push({ effortRef: key, projectId: effort.projectId, stage: effort.stage,
          remainingMinutes: remaining, reason: 'beyond_horizon' });
      }
    }

    const slots: CapacitySlot[] = [];
    for (const memberId of memberIds) {
      for (const day of days) {
        const cell = grid.get(keyOf(memberId, day))!;
        const startsAt = londonWallTimeToUtc(day, Math.floor(cell.startMinute / 60), cell.startMinute % 60);
        const endsAt = cell.endMinute >= 1440 ? `${addDays(day, 1)}T00:00:00.000Z`
          : londonWallTimeToUtc(day, Math.floor(cell.endMinute / 60), cell.endMinute % 60);
        slots.push({
          memberId, day, startsAt, endsAt,
          workingMinutes: cell.workingMinutes, blockedMinutes: cell.blockedMinutes,
          reservedMinutes: cell.reserveMinutes, committedMinutes: cell.committedMinutes,
          plannedMinutes: cell.plannedMinutes, freeMinutes: cell.freeMinutes, provisional
        });
      }
    }
    const freeSlots = slots.filter((slot) => slot.freeMinutes > 0)
      .sort((a, b) => a.day.localeCompare(b.day) || a.memberId.localeCompare(b.memberId));
    const earliestStart = freeSlots[0]?.day ?? null;
    const earliestStartAt = freeSlots[0]?.startsAt ?? null;
    const requestedMinutes = Number.isFinite(context.requestedMinutes) && context.requestedMinutes! > 0
      ? Math.round(context.requestedMinutes!) : null;
    let feasibleStart: string | null = null;
    if (requestedMinutes !== null) {
      for (const day of days) {
        const dayFree = slots.filter((slot) => slot.day === day).reduce((sum, slot) => sum + slot.freeMinutes, 0);
        if (dayFree >= requestedMinutes) { feasibleStart = day; break; }
      }
    }
    return {
      ok: true as const, windowStart: start, windowEnd: end, weeks: 13,
      scenarioId, includeTentative, provisional, staleCalendar,
      slots, allocations: generated, overloads, competingHolds, unfinished,
      expiredHolds, earliestStart, earliestStartAt, feasibleStart,
      members: memberIds,
      totals: {
        workingMinutes: slots.reduce((sum, slot) => sum + slot.workingMinutes, 0),
        blockedMinutes: slots.reduce((sum, slot) => sum + slot.blockedMinutes, 0),
        reservedMinutes: slots.reduce((sum, slot) => sum + slot.reservedMinutes, 0),
        committedMinutes: slots.reduce((sum, slot) => sum + slot.committedMinutes, 0),
        plannedMinutes: slots.reduce((sum, slot) => sum + slot.plannedMinutes, 0),
        freeMinutes: slots.reduce((sum, slot) => sum + slot.freeMinutes, 0),
        unfinishedMinutes: unfinished.reduce((sum, item) => sum + item.remainingMinutes, 0)
      }
    };
  } catch {
    return { ok: false as const, code: 'invalid_input', slots: [], allocations: [], overloads: [] };
  }
}
