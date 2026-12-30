// Out-of-scope request handling: detect work outside the agreed contract,
// explain why, suggest a fee, draft a separate additional-works agreement and
// build the bill lines and client email. Pure module: no database or server
// imports, so tests and the app share the same rules.

import {
  assessClientTaskScope, type ClientTaskScopeResult, type ContractScopeInput
} from './project-workflow.ts';

export const OUT_OF_SCOPE_REQUEST_MAX = 1200;
export const OUT_OF_SCOPE_REASON_MAX = 1000;
export const OUT_OF_SCOPE_TITLE_MAX = 160;
export const OUT_OF_SCOPE_BODY_MAX = 6000;
export const OUT_OF_SCOPE_LIST_MAX = 24;
export const OUT_OF_SCOPE_ITEM_MAX = 160;
export const OUT_OF_SCOPE_BILL_LINES_MAX = 12;
export const OUT_OF_SCOPE_BILL_TEXT_MAX = 200;
export const OUT_OF_SCOPE_DEFAULT_FEE_PENCE = 25000;
export const OUT_OF_SCOPE_DUE_DAYS = 7;

export interface OutOfScopeBillLine {
  description: string;
  amount_pence: number;
}

export interface OutOfScopeFeeScheduleItem {
  group_key?: string;
  label?: string;
  amount_pence?: number;
}

export interface OutOfScopeRateLine {
  code?: string;
  label?: string;
  method?: string;
  pricePence?: number | null;
  hourlyRatePence?: number | null;
}

export interface OutOfScopePolicyHint {
  minimumFeePence?: number | null;
  rateLines?: OutOfScopeRateLine[] | null;
}

export interface OutOfScopePlanInput {
  requestText: string;
  scope: ContractScopeInput | null | undefined;
  revisionsUsed?: number;
  requestedRooms?: string[];
  requestedDeliverables?: string[];
  feeSchedule?: OutOfScopeFeeScheduleItem[] | null;
  policy?: OutOfScopePolicyHint | null;
  projectTitle?: string | null;
  clientName?: string | null;
  issuedOn?: string;
  dueOn?: string;
}

export interface OutOfScopePlan {
  disposition: ClientTaskScopeResult['disposition'];
  reason: string;
  extraRooms: string[];
  extraDeliverables: string[];
  covers: string[];
  exclusions: string[];
  feePence: number | null;
  feeBasis: string;
  suggestedFeePence: number | null;
  contractTitle: string;
  contractBody: string;
  billLines: OutOfScopeBillLine[];
  billDescription: string;
}

/** Remove control characters and collapse whitespace, keeping the text short. */
export function cleanOutOfScopeText(value: string | null | undefined, max: number): string {
  const clean = String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return clean.length > max ? clean.slice(0, max).trimEnd() : clean;
}

function cleanSingleLine(value: string | null | undefined, max: number): string {
  return cleanOutOfScopeText(value, max * 2).replace(/\s+/g, ' ').trim().slice(0, max).trimEnd();
}

/** Trim a list of lines: no blanks, no duplicates, each entry capped. */
export function cleanOutOfScopeList(values: readonly string[] | null | undefined, maxItems = OUT_OF_SCOPE_LIST_MAX): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of values ?? []) {
    const entry = cleanSingleLine(raw, OUT_OF_SCOPE_ITEM_MAX);
    if (!entry) continue;
    const key = entry.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
    if (out.length >= maxItems) break;
  }
  return out;
}

/** GBP text for bills and emails. Whole pounds drop the pence. */
export function outOfScopeMoney(pence: number): string {
  const safe = Number.isFinite(pence) ? Math.max(0, Math.round(pence)) : 0;
  return `£${(safe / 100).toLocaleString('en-GB', {
    minimumFractionDigits: safe % 100 === 0 ? 0 : 2, maximumFractionDigits: 2
  })}`;
}

/** Long date for a YYYY-MM-DD value, formatted in UTC so the day never shifts. */
export function outOfScopeDate(value: string | null | undefined): string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const date = new Date(`${value}T12:00:00Z`);
  if (!Number.isFinite(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(date);
}

/** Add days to a YYYY-MM-DD date and return the new YYYY-MM-DD date. */
export function addOutOfScopeDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T12:00:00Z`);
  if (!Number.isFinite(date.getTime())) return isoDate;
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function roundUpTo(value: number, step: number): number {
  return Math.ceil(value / step) * step;
}

/**
 * Suggest an additional fee. Order: the agreed fee schedule (fee per room
 * times the extra items, rounded up to £50), then a matching studio rate
 * line or minimum fee, then a clearly labelled default.
 */
export function suggestOutOfScopeFee(input: {
  feeSchedule?: OutOfScopeFeeScheduleItem[] | null;
  policy?: OutOfScopePolicyHint | null;
  scope?: ContractScopeInput | null;
  extraCount?: number;
  covers?: readonly string[];
}): { pence: number; basis: string } {
  const feeTotal = Math.round((input.feeSchedule ?? [])
    .reduce((sum, entry) => sum + (Number.isFinite(Number(entry?.amount_pence)) ? Math.max(0, Number(entry?.amount_pence)) : 0), 0));
  const rooms = Math.max(1, input.scope?.rooms?.length ?? 0);
  const extras = Math.max(1, Math.trunc(input.extraCount ?? 1));
  if (feeTotal > 0) {
    const raw = (feeTotal / rooms) * extras;
    const pence = Math.max(15000, roundUpTo(raw, 5000));
    const perRoom = Math.max(15000, roundUpTo(feeTotal / rooms, 5000));
    const basis = extras === 1
      ? `Based on the agreed fee of ${outOfScopeMoney(feeTotal)} across ${rooms} ${rooms === 1 ? 'room' : 'rooms'} (${outOfScopeMoney(perRoom)} for each extra room or item), rounded up to the nearest £50.`
      : `Based on the agreed fee of ${outOfScopeMoney(feeTotal)} across ${rooms} ${rooms === 1 ? 'room' : 'rooms'} for ${extras} extra items, rounded up to the nearest £50.`;
    return { pence, basis };
  }

  const policy = input.policy ?? null;
  const text = (input.covers ?? []).join(' ').toLowerCase();
  const keywords = [...new Set(text.split(/[^a-z0-9]+/).filter((word) => word.length >= 5))];
  const lines = (policy?.rateLines ?? []).filter((line) => line && typeof line === 'object');
  const matched = lines.find((line) => {
    const label = `${line.code ?? ''} ${line.label ?? ''}`.toLowerCase();
    return /extra|additional|variation|further|room/.test(label)
      || keywords.some((word) => label.includes(word));
  });
  if (matched) {
    const label = cleanSingleLine(matched.label || matched.code || 'studio rate line', 120);
    if (matched.method === 'minutes') {
      const hourly = Math.max(0, Math.round(Number(matched.hourlyRatePence ?? 0)));
      if (hourly > 0) {
        return { pence: hourly, basis: `Based on the studio rate line "${label}" (${outOfScopeMoney(hourly)} per hour, one hour minimum).` };
      }
    }
    const price = Math.max(0, Math.round(Number(matched.pricePence ?? 0)));
    if (price > 0) {
      return { pence: price, basis: `Based on the studio rate line "${label}" (${outOfScopeMoney(price)}).` };
    }
  }
  const minimum = Math.max(0, Math.round(Number(policy?.minimumFeePence ?? 0)));
  if (minimum > 0) {
    return { pence: minimum, basis: `Based on the studio minimum fee (${outOfScopeMoney(minimum)}).` };
  }
  return {
    pence: OUT_OF_SCOPE_DEFAULT_FEE_PENCE,
    basis: `Default suggestion of ${outOfScopeMoney(OUT_OF_SCOPE_DEFAULT_FEE_PENCE)}. No agreed fee schedule or matching studio rate line was found, so check this before sending.`
  };
}

/** What the separate agreement covers, from the detected extra rooms and services. */
export function outOfScopeCovers(extraRooms: string[], extraDeliverables: string[]): string[] {
  const covers: string[] = [];
  for (const room of extraRooms) covers.push(`Additional design work for the ${room}`);
  for (const deliverable of extraDeliverables) covers.push(`Additional service: ${deliverable}`);
  return cleanOutOfScopeList(covers);
}

export function outOfScopeExclusions(scope?: ContractScopeInput | null): string[] {
  const base = ['Work outside the items listed in clause 1'];
  const fromContract = cleanOutOfScopeList(scope?.exclusions ?? [], 12)
    .map((entry) => `Anything excluded by the main appointment, including: ${entry}`);
  return cleanOutOfScopeList([...base, ...fromContract], 16);
}

function defaultBillDescription(covers: readonly string[], title: string): string {
  const detail = covers.length ? covers.join('; ') : title;
  return cleanSingleLine(`Additional fee - ${detail}`, OUT_OF_SCOPE_BILL_TEXT_MAX);
}

/**
 * Build the separate additional-works agreement. Plain English, England and
 * Wales law, and limited to the extra work so the main appointment is not
 * disturbed. The studio can edit every clause before it is sent.
 */
export function buildOutOfScopeContract(input: {
  projectTitle: string;
  clientName: string;
  requestText: string;
  reason: string;
  covers: string[];
  exclusions: string[];
  feePence: number;
  issuedOn: string;
  dueOn: string;
}): { title: string; body: string } {
  const project = cleanSingleLine(input.projectTitle || 'this project', 120);
  const client = cleanSingleLine(input.clientName || 'the Client', 120);
  const issued = outOfScopeDate(input.issuedOn) || input.issuedOn;
  const due = outOfScopeDate(input.dueOn) || input.dueOn;
  const request = cleanSingleLine(input.requestText, 320);
  const covers = input.covers.length
    ? input.covers.map((entry) => `- ${entry}`).join('\n')
    : '- Additional work described in the Client\'s request';
  const exclusions = input.exclusions.length
    ? input.exclusions.join('; ')
    : 'any work outside the items listed in clause 1';
  const title = cleanSingleLine(`Additional works agreement - ${project}`, OUT_OF_SCOPE_TITLE_MAX);
  const body = cleanOutOfScopeText([
    'ADDITIONAL WORKS AGREEMENT',
    '',
    `Project: ${project}`,
    `Client: ${client}`,
    `Date: ${issued}`,
    `Request reviewed: "${request}"`,
    '',
    '1. What this agreement covers',
    'This is a separate agreement between the Client and Own Interior Design Limited (the Studio) for additional work that is outside the scope of the main appointment for this project. It covers only:',
    covers,
    'It does not change the main appointment except as set out in this agreement.',
    '',
    '2. Why this work is outside the agreed scope',
    input.reason,
    '',
    '3. Additional fee and payment',
    `The additional fee for this work is ${outOfScopeMoney(input.feePence)}. An invoice for the same amount is issued with this agreement and is due by ${due}.`,
    'Any VAT is charged in line with the main appointment.',
    '',
    '4. Start of work',
    'The Studio will start this additional work only after the Client accepts this agreement in writing and pays the additional fee, or the Studio agrees other payment terms in writing.',
    '',
    '5. Exclusions',
    `This agreement does not cover: ${exclusions}. All other exclusions in the main appointment continue to apply.`,
    '',
    '6. Effect on the main appointment',
    'All other terms of the main appointment remain in force. If this agreement conflicts with the main appointment about the additional work, this agreement applies to that work only. Nothing in this agreement affects the statutory rights of a Client who is a consumer.',
    '',
    '7. Changes, timing and cancellation',
    'Any further change to this additional work must be agreed in writing and may change the fee and timing. Either party may cancel additional work that has not started. The Client pays for additional work properly carried out up to the date of cancellation. Time is not of the essence unless agreed in writing.',
    '',
    '8. Law and jurisdiction',
    'This agreement is governed by the laws of England and Wales. The courts of England and Wales have exclusive jurisdiction.',
    '',
    'Signed for the Studio: ______________________    Date: ____________',
    'Accepted by the Client: ____________________    Date: ____________',
    'Name: ____________________________________',
    '',
    'Own Interior Design Limited, 30 Clumber Court, Nottingham, NG7 1EE. Registered in England and Wales, company 09488159.'
  ].join('\n'), OUT_OF_SCOPE_BODY_MAX);
  return { title, body };
}

export function outOfScopeBillLines(description: string, feePence: number): OutOfScopeBillLine[] {
  const amount = Math.round(feePence);
  if (!Number.isFinite(amount) || amount < 1) return [];
  return [{ description: cleanSingleLine(description, OUT_OF_SCOPE_BILL_TEXT_MAX) || 'Additional design fee', amount_pence: amount }];
}

/** Check bill lines from the database or a form. Returns null when they do not sum to the fee. */
export function normaliseOutOfScopeBillLines(lines: unknown, feePence: number | null): OutOfScopeBillLine[] {
  const list: OutOfScopeBillLine[] = [];
  let total = 0;
  if (Array.isArray(lines)) {
    for (const entry of lines.slice(0, OUT_OF_SCOPE_BILL_LINES_MAX)) {
      if (!entry || typeof entry !== 'object') continue;
      const description = cleanSingleLine(String((entry as { description?: unknown }).description ?? ''), OUT_OF_SCOPE_BILL_TEXT_MAX);
      const amount = Math.round(Number((entry as { amount_pence?: unknown }).amount_pence));
      if (!description || !Number.isFinite(amount) || amount < 1 || amount > 100000000) continue;
      list.push({ description, amount_pence: amount });
      total += amount;
    }
  }
  if (!list.length || feePence == null || total !== feePence) return [];
  return list;
}

/** Full plan for one request: disposition, reason, draft agreement and bill. */
export function planOutOfScopeRequest(input: OutOfScopePlanInput): OutOfScopePlan {
  const requestText = cleanOutOfScopeText(input.requestText, OUT_OF_SCOPE_REQUEST_MAX);
  const result = assessClientTaskScope({
    requestText,
    rooms: cleanOutOfScopeList(input.requestedRooms, 12),
    deliverables: cleanOutOfScopeList(input.requestedDeliverables, 12),
    revisionsUsed: input.revisionsUsed ?? 0
  }, input.scope);
  const reason = cleanOutOfScopeText(result.reason, OUT_OF_SCOPE_REASON_MAX);
  if (result.disposition !== 'out_of_scope') {
    return {
      disposition: result.disposition, reason, extraRooms: [], extraDeliverables: [],
      covers: [], exclusions: [], feePence: null, feeBasis: '', suggestedFeePence: null,
      contractTitle: '', contractBody: '', billLines: [], billDescription: ''
    };
  }

  const issuedOn = input.issuedOn ?? new Date().toISOString().slice(0, 10);
  const dueOn = input.dueOn ?? addOutOfScopeDays(issuedOn, OUT_OF_SCOPE_DUE_DAYS);
  let covers = outOfScopeCovers(result.extraRooms, result.extraDeliverables);
  if (!covers.length) {
    covers = [cleanSingleLine(`Additional work requested: ${requestText}`, OUT_OF_SCOPE_ITEM_MAX)];
  }
  const exclusions = outOfScopeExclusions(input.scope);
  const suggestion = suggestOutOfScopeFee({
    feeSchedule: input.feeSchedule,
    policy: input.policy,
    scope: input.scope,
    extraCount: result.extraRooms.length + result.extraDeliverables.length,
    covers
  });
  const contract = buildOutOfScopeContract({
    projectTitle: input.projectTitle ?? 'this project',
    clientName: input.clientName ?? 'the Client',
    requestText, reason, covers, exclusions, feePence: suggestion.pence, issuedOn, dueOn
  });
  const billDescription = defaultBillDescription(covers, contract.title);
  return {
    disposition: 'out_of_scope', reason, extraRooms: result.extraRooms, extraDeliverables: result.extraDeliverables,
    covers, exclusions, feePence: suggestion.pence, suggestedFeePence: suggestion.pence,
    feeBasis: cleanOutOfScopeText(suggestion.basis, 300),
    contractTitle: contract.title, contractBody: contract.body,
    billLines: outOfScopeBillLines(billDescription, suggestion.pence), billDescription
  };
}

/** Draft client email for an approved out-of-scope agreement. */
export function buildOutOfScopeEmail(input: {
  clientName: string;
  projectTitle: string;
  requestText: string;
  reason: string;
  contractTitle: string;
  contractBody: string;
  feePence: number;
  invoiceReference: string;
  dueOn: string;
  projectUrl: string;
}): { subject: string; body: string } {
  const client = cleanSingleLine(input.clientName || 'there', 120);
  const project = cleanSingleLine(input.projectTitle || 'your project', 120);
  const subject = cleanSingleLine(`Additional works agreement and invoice - ${project}`, 160);
  const due = outOfScopeDate(input.dueOn) || input.dueOn;
  const request = cleanSingleLine(input.requestText, 500);
  const reason = cleanSingleLine(input.reason, 600);
  const body = [
    `Hello ${client},`,
    '',
    `We have reviewed your request for ${project}:`,
    `"${request}"`,
    '',
    `This request is outside the agreed scope. ${reason}`,
    '',
    `We have prepared a separate agreement for the extra work: ${input.contractTitle}`,
    '',
    cleanOutOfScopeText(input.contractBody, 4300),
    '',
    '(The full agreement is shown on your project page.)',
    '',
    `The additional fee is ${outOfScopeMoney(input.feePence)}. Invoice ${input.invoiceReference} is due by ${due}. Work on this extra request will start only after you accept the separate agreement in writing and the additional fee is paid, or we agree other payment terms in writing.`,
    '',
    'You can see the agreement and the invoice on your project page:',
    input.projectUrl,
    '',
    'Own. Interior Design'
  ].join('\n');
  return { subject, body: body.length > 8000 ? body.slice(0, 7997).trimEnd() + '...' : body };
}

export const clientOutOfScopeStatusLabels: Record<string, string> = {
  draft: 'Draft - not sent',
  approved: 'Approved and sent',
  discarded: 'Discarded'
};
