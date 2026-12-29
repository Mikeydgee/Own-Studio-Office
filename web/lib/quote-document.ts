import { formatPounds, shiftDate } from './growth.ts';

export const quoteValidityDays = 30;
export const maxQuoteItems = 12;
export const maxItemDescription = 200;
export const maxQuotePence = 100_000_000;

export interface QuoteItem {
  description: string;
  amount_pence: number;
}

export interface QuoteDraft {
  clientName: string;
  projectTitle: string;
  scope: string;
  items: QuoteItem[];
  sentOn: string;
  validUntil: string;
}

export const quoteDocumentStatusLabels = {
  draft: 'Not sent',
  queued: 'Queued to send',
  sent: 'Sent',
  attention: 'Check the send'
} as const;

/** What the send form should show, including when email keys are missing. */
export function quoteSendState(
  document: Pick<QuoteDocumentRecord, 'status'> | null | undefined,
  outbound: boolean
): 'ready' | 'no-document' | 'already-sent' | 'email-off' {
  if (!document) return 'no-document';
  if (document.status !== 'draft' && document.status !== 'attention') return 'already-sent';
  return outbound ? 'ready' : 'email-off';
}

export interface QuoteDocumentRecord {
  id: string;
  enquiry_id: string;
  version: number;
  total_pence: number;
  sent_on: string;
  valid_until: string;
  status: 'draft' | 'queued' | 'sent' | 'attention';
  created_at: string;
  failure_reason?: string | null;
  mail_id?: string | null;
  mail_status?: string | null;
  delivery_status?: string | null;
  delivery_event_at?: string | null;
}

/** The newest stored version, by version number rather than list order. */
export function newestQuoteDocument<T extends { version: number }>(rows: T[]): T | null {
  return rows.reduce<T | null>((latest, row) => (!latest || row.version > latest.version ? row : latest), null);
}

/** Format a stored pence amount for the pounds input, for example 240000 becomes "2400". */
export function quoteAmountInput(pence: number | null | undefined) {
  if (pence === null || pence === undefined) return '';
  return (pence / 100).toFixed(pence % 100 ? 2 : 0);
}

/** A quote is valid for 30 days from the day it is sent. */
export const defaultValidUntil = (sentOn: string) => shiftDate(sentOn.slice(0, 10), quoteValidityDays);

/** Read the repeated item rows from the quote form. Empty rows are ignored. */
export function quoteItemsFromForm(read: (name: string) => string): QuoteItem[] {
  const items: QuoteItem[] = [];
  for (let index = 0; index < maxQuoteItems; index += 1) {
    const description = read(`item_${index}_description`).trim();
    const raw = read(`item_${index}_amount`).trim();
    if (!description && !raw) continue;
    const amount = amountPence(raw);
    if (!description || description.length > maxItemDescription || amount === null) continue;
    items.push({ description, amount_pence: amount });
  }
  return items;
}

/** A plain decimal amount, in pounds, becomes pence. */
export function amountPence(raw: string): number | null {
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(raw.trim())) return null;
  const [pounds, decimals = ''] = raw.trim().split('.');
  const pence = Number(pounds) * 100 + Number(decimals.padEnd(2, '0'));
  return Number.isSafeInteger(pence) && pence <= maxQuotePence ? pence : null;
}

export const quoteTotal = (items: QuoteItem[]) =>
  items.reduce((sum, item) => sum + item.amount_pence, 0);

/** The scope must name the work. A blank line becomes a clear default. */
export function quoteScope(text: string, enquiryType: string | null) {
  const clean = text.trim().replace(/\s+/g, ' ');
  if (clean) return clean.slice(0, 2000);
  const type = (enquiryType ?? '').trim();
  return `Interior design services${type ? ` for this ${type.toLowerCase()} project` : ''}, as agreed with the studio.`;
}

export function quoteEmailSubject(reference: string, version: number) {
  return `Your quote from Own. Interior Design (v${version}${reference ? ` · ${reference}` : ''})`.slice(0, 160);
}

export function quoteEmailBody(input: {
  clientName: string;
  reference: string;
  version: number;
  totalPence: number;
  validUntil: string;
  studioUrl?: string;
}) {
  const first = input.clientName.trim().split(/\s+/)[0] || 'there';
  const lines = [
    `Hello ${first},`,
    '',
    `Thank you for the time you have given us. Our quote${input.reference ? ` for ${input.reference}` : ''} is attached as a PDF, version ${input.version}.`,
    '',
    `Total: ${formatPounds(input.totalPence)}`,
    `Valid until: ${longDate(input.validUntil)}`,
    '',
    'The PDF sets out the scope and each line of the investment. Reply to this email if anything needs to change, and we will send a new version.',
    '',
    'With best wishes,',
    'John',
    'Own. Interior Design'
  ];
  if (input.studioUrl) lines.push('', input.studioUrl);
  return lines.join('\n').slice(0, 10000);
}

export function quoteFileName(reference: string, version: number) {
  const safe = (reference || 'quote').replace(/[^A-Za-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return `Own-quote-${safe || 'quote'}-v${version}.pdf`;
}

export function longDate(value: string) {
  const date = new Date(`${value.slice(0, 10)}T12:00:00Z`);
  if (!Number.isFinite(date.getTime())) return value;
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'
  }).format(date);
}

/** The newest document for each enquiry, used by the quiet-quote nudge. */
export function latestQuoteDocuments<T extends { enquiry_id: string; version: number }>(rows: T[]) {
  const latest = new Map<string, T>();
  for (const row of rows) {
    const current = latest.get(row.enquiry_id);
    if (!current || row.version > current.version) latest.set(row.enquiry_id, row);
  }
  return latest;
}
