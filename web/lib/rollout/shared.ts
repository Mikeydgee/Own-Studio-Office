import { createHash } from 'node:crypto';

/**
 * Shared foundations for the Studio Desk rollout (F01–F28).
 * Pure helpers here are safe to import from server components, server actions
 * and node:test files. Do not import this module in a client component.
 */

export const featureIds = [
  'F01', 'F02', 'F03', 'F04', 'F05', 'F06', 'F07', 'F08', 'F09', 'F10',
  'F11', 'F12', 'F13', 'F14', 'F15', 'F16', 'F17', 'F18', 'F19', 'F20',
  'F21', 'F22', 'F23', 'F24', 'F25', 'F26', 'F27', 'F28'
] as const;
export type FeatureId = typeof featureIds[number];
export type RolloutMode = 'off' | 'shadow' | 'pilot' | 'live';

export const rolloutModes: readonly RolloutMode[] = ['off', 'shadow', 'pilot', 'live'];

export interface RolloutActor {
  uid?: string;
  role?: string | null;
  owner?: boolean;
  enabled?: boolean;
  aal?: string | null;
  pilot?: boolean;
}

export interface RolloutSession {
  uid: string;
  role: 'owner' | 'staff' | 'client' | 'anon';
  enabled: boolean;
  aal?: string | null;
  pilot?: boolean;
  clientProjectIds?: string[];
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function isIsoDateTime(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 40
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
    && Number.isFinite(Date.parse(value));
}

export function safeText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  return trimmed.length > 0 && trimmed.length <= max ? trimmed : null;
}

export function wholeNumber(value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
    ? value : null;
}

/** Signed pence rounded half away from zero. */
export function roundHalfUp(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.sign(value) * Math.floor(Math.abs(value) + 0.5);
}

function scaledDecimal(value: number | string, scale: number): bigint | null {
  if (typeof value === 'number' && !Number.isFinite(value)) return null;
  const raw = String(value).trim();
  const match = raw.match(/^([+-])?(\d{1,12})(?:\.(\d{1,9}))?$/);
  if (!match) return null;
  const sign = match[1] === '-' ? -1n : 1n;
  const fraction = (match[3] ?? '').slice(0, scale).padEnd(scale, '0');
  if ((match[3] ?? '').length > scale && /[1-9]/.test((match[3] ?? '').slice(scale))) return null;
  const digits = BigInt(match[2] + fraction);
  return sign * digits;
}

function divideHalfAwayFromZero(numerator: bigint, denominator: bigint): number {
  if (denominator <= 0n) return 0;
  const negative = numerator < 0n;
  const magnitude = negative ? -numerator : numerator;
  const quotient = (magnitude + denominator / 2n) / denominator;
  return Number(negative ? -quotient : quotient);
}

/** One line amount in pence for fixed, quantity × unit, or minutes × hourly. */
export function calculateLinePence(input: {
  method?: 'fixed' | 'quantity' | 'minutes';
  quantity?: number | string;
  unitPricePence?: number;
  hourlyRatePence?: number;
  minutes?: number | string;
  fixedPence?: number;
}): number {
  if (input.method === 'minutes') {
    const minutes = scaledDecimal(input.minutes ?? 0, 6);
    const rate = wholeNumber(input.hourlyRatePence, 0, 100_000_000);
    if (minutes === null || rate === null) return 0;
    return divideHalfAwayFromZero(minutes * BigInt(rate), 60n * 1_000_000n);
  }
  if (input.method === 'quantity' || input.unitPricePence !== undefined) {
    const quantity = scaledDecimal(input.quantity ?? 1, 6);
    const unit = wholeNumber(input.unitPricePence, 0, 100_000_000);
    if (quantity === null || unit === null) return 0;
    return divideHalfAwayFromZero(quantity * BigInt(unit), 1_000_000n);
  }
  return wholeNumber(input.fixedPence, 0, 1_000_000_000) ?? 0;
}

export function vatPence(netPence: number, vatBps: number): number {
  if (!Number.isSafeInteger(netPence) || !Number.isSafeInteger(vatBps)) return 0;
  return divideHalfAwayFromZero(BigInt(netPence) * BigInt(vatBps), 10_000n);
}

export function marginBasisPoints(contributionPence: number, revenuePence: number): number | null {
  if (!Number.isSafeInteger(contributionPence) || !Number.isSafeInteger(revenuePence) || revenuePence <= 0) return null;
  return Math.round((contributionPence * 10_000) / revenuePence);
}

const gbp = new Intl.NumberFormat('en-GB', {
  style: 'currency', currency: 'GBP', minimumFractionDigits: 2, maximumFractionDigits: 2
});

export function formatPence(pence: number | null | undefined): string {
  return pence === null || pence === undefined ? '—' : gbp.format(pence / 100);
}

const londonPartsFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', weekday: 'short'
});

export interface LondonParts {
  date: string;
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: string;
  weekdayIndex: number;
}

const weekdays: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function londonParts(value: string | Date | number): LondonParts {
  const instant = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(instant.getTime())) throw new Error('Invalid instant');
  const parts = Object.fromEntries(londonPartsFormatter.formatToParts(instant)
    .filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  const hour = Number(parts.hour) % 24;
  const minute = Number(parts.minute);
  const second = Number(parts.second);
  const weekday = String(parts.weekday);
  return {
    date: `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    year, month, day, hour, minute, second, weekday, weekdayIndex: weekdays[weekday] ?? 0
  };
}

export function londonDate(value: string | Date | number): string {
  return londonParts(value).date;
}

export function londonToday(now: string | Date = new Date()): string {
  return londonDate(now);
}

/** Convert a Europe/London wall-clock time to a UTC ISO instant, across BST. */
export function londonWallTimeToUtc(date: string, hour: number, minute = 0): string {
  if (!isIsoDate(date) || !Number.isInteger(hour) || hour < 0 || hour > 23
    || !Number.isInteger(minute) || minute < 0 || minute > 59) {
    throw new Error('Invalid London wall time');
  }
  const [y, m, d] = date.split('-').map(Number);
  const desired = Date.UTC(y, m - 1, d, hour, minute);
  let guess = desired;
  for (let i = 0; i < 4; i += 1) {
    const p = londonParts(new Date(guess));
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    const delta = desired - asUtc;
    if (delta === 0) break;
    guess += delta;
  }
  return new Date(guess).toISOString();
}

export function addDays(date: string, days: number): string {
  if (!isIsoDate(date) || !Number.isInteger(days)) throw new Error('Invalid date');
  const [y, m, d] = date.split('-').map(Number);
  const shifted = new Date(Date.UTC(y, m - 1, d + days, 12));
  return shifted.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  if (!isIsoDate(from) || !isIsoDate(to)) return 0;
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
}

export function weekStartMonday(date: string): string {
  if (!isIsoDate(date)) throw new Error('Invalid date');
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
  return addDays(date, -((weekday + 6) % 7));
}

// England and Wales bank holidays relevant to the proposed rollout window.
export const englandWalesHolidays = new Set([
  '2026-01-01', '2026-04-03', '2026-04-06', '2026-05-04', '2026-05-25', '2026-08-31', '2026-12-25', '2026-12-28',
  '2027-01-01', '2027-03-26', '2027-03-29', '2027-05-03', '2027-05-31', '2027-08-30', '2027-12-27', '2027-12-28',
  '2028-01-03', '2028-04-14', '2028-04-17', '2028-05-01', '2028-05-29', '2028-08-28', '2028-12-25', '2028-12-26'
]);

export function isEnglandWorkingDay(date: string, holidays = englandWalesHolidays): boolean {
  if (!isIsoDate(date)) return false;
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
  return weekday >= 1 && weekday <= 5 && !holidays.has(date);
}

export function nextWorkingDay(date: string, holidays = englandWalesHolidays): string {
  let next = date;
  for (let i = 0; i < 400; i += 1) {
    next = addDays(next, 1);
    if (isEnglandWorkingDay(next, holidays)) return next;
  }
  return next;
}

export function workingDayOnOrAfter(date: string, holidays = englandWalesHolidays): string {
  let next = date;
  for (let i = 0; i < 400; i += 1) {
    if (isEnglandWorkingDay(next, holidays)) return next;
    next = addDays(next, 1);
  }
  return next;
}

export function addWorkingDays(date: string, count: number, holidays = englandWalesHolidays): string {
  let next = date;
  for (let i = 0; i < Math.max(0, Math.abs(count)); i += 1) {
    next = nextWorkingDay(next, holidays);
  }
  if (count < 0) {
    let back = date;
    for (let i = 0; i < -count; i += 1) {
      do { back = addDays(back, -1); } while (!isEnglandWorkingDay(back, holidays));
    }
    return back;
  }
  return next;
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
}

export function sha256(value: unknown): string {
  const text = typeof value === 'string' ? value : canonicalJson(value);
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export function clampPageSize(value: unknown, fallback = 25): number {
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isSafeInteger(number) && number >= 1 && number <= 100 ? number : fallback;
}

export interface Receipt {
  id: string;
  outcome: 'accepted' | 'replayed' | 'conflict' | 'denied' | 'invalid' | 'unavailable';
  revision?: number;
  code?: string;
  message?: string;
}

export function commandReceipt(outcome: Receipt['outcome'], id: string, extra: Partial<Receipt> = {}): Receipt {
  return { id, outcome, ...extra };
}

export function compareDates(a: string | null | undefined, b: string | null | undefined): number {
  return (a ?? '').localeCompare(b ?? '');
}

export function compareText(a: string | null | undefined, b: string | null | undefined): number {
  return (a ?? '').localeCompare(b ?? '', 'en-GB');
}

export function uniqueBy<T>(rows: T[], key: (row: T) => string): T[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const value = key(row);
    if (seen.has(value)) return false;
    seen.add(value);
    return true;
  });
}

export function groupBy<T>(rows: T[], key: (row: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const value = key(row);
    const list = map.get(value) ?? [];
    list.push(row);
    map.set(value, list);
  }
  return map;
}
