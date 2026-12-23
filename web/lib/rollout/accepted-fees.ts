import { readRows } from './reads.ts';

/**
 * Shared accepted-fee mapping for F15 margin and F28 attribution.
 * Accepted fees live in `studio_income` (accepted quote invoices) and
 * `studio_proposal_basis` (accepted proposals). Quote document statuses never
 * hold "accepted" or "won", so they are only used to find the enquiry id.
 */
export interface AcceptedIncomeRow {
  id: string;
  project_id?: string | null;
  accepted_quote_id?: string | null;
  accepted_quote_version?: number | null;
  accepted_on?: string | null;
  amount_pence?: number | null;
  kind?: string | null;
  voided_at?: string | null;
}

export interface AcceptedBasisRow {
  id: string;
  quote_id?: string | null;
  quote_version?: number | null;
  enquiry_id?: string | null;
  project_id?: string | null;
  total_pence?: number | null;
  line_trace?: unknown;
  state?: string | null;
  accepted_at?: string | null;
  supersedes_id?: string | null;
}

export interface AcceptedQuoteLink {
  id: string;
  enquiry_id?: string | null;
}

export interface AcceptedProjectLink {
  id: string;
  source_enquiry_id?: string | null;
}

export interface AcceptedFee {
  id: string;
  quoteId: string;
  quoteVersion: number;
  enquiryId: string | null;
  projectId: string | null;
  revision: number;
  /** Net fee after VAT (BQ-15): margin and attribution use this figure. */
  netPence: number;
  grossPence: number;
  vatPence: number;
  vatBasis: 'line_trace' | 'standard_20';
  acceptedAt: string | null;
  accepted: true;
  status: 'accepted';
  voided: boolean;
  evidenceRef: string;
  source: 'income' | 'proposal';
}

export interface AcceptedFeeInputs {
  incomes?: AcceptedIncomeRow[];
  bases?: AcceptedBasisRow[];
  quotes?: AcceptedQuoteLink[];
  projects?: AcceptedProjectLink[];
}

const wholePence = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;

export const STANDARD_VAT_BPS = 2000;

/** Remove standard 20% VAT from a gross total, rounded to the nearest penny. */
export function netAfterVat(grossPence: number, vatBps = STANDARD_VAT_BPS): number {
  const gross = Number.isSafeInteger(grossPence) && grossPence > 0 ? grossPence : 0;
  const bps = Number.isSafeInteger(vatBps) && vatBps >= 0 && vatBps <= 10_000 ? vatBps : STANDARD_VAT_BPS;
  return Math.round((gross * 10_000) / (10_000 + bps));
}

/** Sum recorded net and gross amounts from a proposal line trace when every line has a net figure. */
function traceAmounts(trace: unknown): { netPence: number; grossPence: number } | null {
  if (!Array.isArray(trace) || !trace.length) return null;
  let netPence = 0;
  let grossPence = 0;
  for (const line of trace) {
    if (!line || typeof line !== 'object' || Array.isArray(line)) return null;
    const row = line as Record<string, unknown>;
    const net = row.netPence;
    if (typeof net !== 'number' || !Number.isSafeInteger(net) || net < 0) return null;
    const vat = typeof row.vatPence === 'number' && Number.isSafeInteger(row.vatPence) && row.vatPence >= 0 ? row.vatPence : 0;
    const gross = typeof row.grossPence === 'number' && Number.isSafeInteger(row.grossPence) && row.grossPence >= net ? row.grossPence : net + vat;
    netPence += net;
    grossPence += gross;
  }
  return { netPence, grossPence };
}

function revisionOf(value: unknown): number {
  return Number.isSafeInteger(value) && Number(value) > 0 ? Number(value) : 1;
}

/**
 * Build one accepted fee per accepted quote. Income rows (whole quote or
 * milestone invoices) are authoritative; an accepted proposal basis is used
 * only when no income row exists for that quote. A voided income row still
 * marks its quote as accounted so it is never resurrected from the proposal.
 */
export function mapAcceptedFees(input: AcceptedFeeInputs): AcceptedFee[] {
  const quoteEnquiry = new Map<string, string | null>();
  for (const quote of input.quotes ?? []) quoteEnquiry.set(quote.id, quote.enquiry_id ?? null);
  const projectEnquiry = new Map<string, string | null>();
  for (const project of input.projects ?? []) projectEnquiry.set(project.id, project.source_enquiry_id ?? null);

  const byQuote = new Map<string, AcceptedFee>();
  const incomeQuotes = new Set<string>();
  const incomesByQuote = new Map<string, AcceptedIncomeRow[]>();
  for (const row of input.incomes ?? []) {
    if (!row.accepted_quote_id) continue;
    if (row.kind && row.kind !== 'invoice') continue;
    incomeQuotes.add(row.accepted_quote_id);
    const list = incomesByQuote.get(row.accepted_quote_id) ?? [];
    list.push(row);
    incomesByQuote.set(row.accepted_quote_id, list);
  }
  for (const [quoteId, rows] of incomesByQuote) {
    const live = rows.filter((row) => !row.voided_at);
    if (!live.length) continue;
    const first = live[0];
    const enquiryId = quoteEnquiry.get(quoteId) ?? (first.project_id ? projectEnquiry.get(first.project_id) ?? null : null);
    // Invoice rows hold the gross amount including VAT. Margin uses the net fee.
    const grossPence = live.reduce((sum, row) => sum + wholePence(row.amount_pence), 0);
    const netPence = netAfterVat(grossPence);
    const revision = Math.max(...rows.map((row) => revisionOf(row.accepted_quote_version)));
    const acceptedAt = rows.map((row) => row.accepted_on).filter((value): value is string => Boolean(value)).sort()[0] ?? null;
    byQuote.set(quoteId, {
      id: quoteId, quoteId, quoteVersion: revision, enquiryId: enquiryId ?? null,
      projectId: first.project_id ?? null, revision, netPence,
      grossPence, vatPence: grossPence - netPence, vatBasis: 'standard_20', acceptedAt,
      accepted: true, status: 'accepted', voided: false,
      evidenceRef: `income:${first.id}`, source: 'income'
    });
  }

  // Latest accepted proposal revision per quote (or per basis id when there is no quote document yet).
  const bestBasis = new Map<string, AcceptedBasisRow>();
  for (const row of input.bases ?? []) {
    if (String(row.state ?? '').toLowerCase() !== 'accepted') continue;
    if (row.quote_id && incomeQuotes.has(row.quote_id)) continue;
    const key = row.quote_id ?? `basis:${row.id}`;
    const current = bestBasis.get(key);
    if (!current || revisionOf(row.quote_version) > revisionOf(current.quote_version)) bestBasis.set(key, row);
  }
  for (const [key, row] of bestBasis) {
    if (byQuote.has(key)) continue;
    const quoteId = row.quote_id ?? row.id;
    const enquiryId = row.enquiry_id ?? quoteEnquiry.get(quoteId) ?? (row.project_id ? projectEnquiry.get(row.project_id) ?? null : null);
    const revision = revisionOf(row.quote_version);
    // Prefer the recorded line net amounts. Otherwise treat the recorded total
    // as gross and remove standard 20% VAT.
    const trace = traceAmounts(row.line_trace);
    const totalGross = wholePence(row.total_pence);
    let netPence: number;
    let grossPence: number;
    let vatBasis: 'line_trace' | 'standard_20';
    if (trace && (totalGross === 0 || trace.netPence <= totalGross)) {
      netPence = trace.netPence;
      grossPence = Math.max(totalGross, trace.grossPence, netPence);
      vatBasis = 'line_trace';
    } else {
      grossPence = totalGross;
      netPence = netAfterVat(grossPence);
      vatBasis = 'standard_20';
    }
    byQuote.set(key, {
      id: row.id, quoteId, quoteVersion: revision, enquiryId: enquiryId ?? null,
      projectId: row.project_id ?? null, revision, netPence,
      grossPence, vatPence: grossPence - netPence, vatBasis,
      acceptedAt: row.accepted_at ?? null, accepted: true, status: 'accepted', voided: false,
      evidenceRef: `proposal:${row.id}:v${revision}`, source: 'proposal'
    });
  }
  return [...byQuote.values()];
}

/** Load accepted fees from the income ledger and accepted proposal basis. */
export async function loadAcceptedFees(
  db: { from: (table: string) => any },
  filter: { projectId?: string; enquiryId?: string } = {}
): Promise<{ fees: AcceptedFee[]; unavailable: boolean; capped: boolean }> {
  const limit = 500;
  let incomeQuery = db.from('studio_income')
    .select('id,project_id,accepted_quote_id,accepted_quote_version,accepted_on,amount_pence,kind,voided_at')
    .not('accepted_quote_id', 'is', null);
  if (filter.projectId) incomeQuery = incomeQuery.eq('project_id', filter.projectId);
  let basisQuery = db.from('studio_proposal_basis')
    .select('id,quote_id,quote_version,enquiry_id,project_id,total_pence,line_trace,state,accepted_at,supersedes_id')
    .eq('state', 'accepted');
  if (filter.projectId && filter.enquiryId) {
    basisQuery = basisQuery.or(`project_id.eq.${filter.projectId},enquiry_id.eq.${filter.enquiryId}`);
  } else if (filter.projectId) {
    basisQuery = basisQuery.eq('project_id', filter.projectId);
  } else if (filter.enquiryId) {
    basisQuery = basisQuery.eq('enquiry_id', filter.enquiryId);
  }
  const [incomes, bases] = await Promise.all([incomeQuery.limit(limit), basisQuery.limit(limit)]);
  const incomeRead = readRows<AcceptedIncomeRow>(incomes, limit);
  const basisRead = readRows<AcceptedBasisRow>(bases, limit);

  const quoteIds = [...new Set([...incomeRead.rows.map((row) => row.accepted_quote_id),
    ...basisRead.rows.map((row) => row.quote_id)].filter((id): id is string => Boolean(id)))];
  const projectIds = [...new Set([...incomeRead.rows, ...basisRead.rows]
    .map((row) => row.project_id).filter((id): id is string => Boolean(id)))];
  let quotes: AcceptedQuoteLink[] = [];
  let quoteUnavailable = false;
  let quoteCapped = false;
  if (quoteIds.length) {
    const result = await db.from('studio_quote_documents')
      .select('id,enquiry_id').in('id', quoteIds).limit(limit);
    const read = readRows<AcceptedQuoteLink>(result, limit);
    quotes = read.rows; quoteUnavailable = read.unavailable; quoteCapped = read.capped;
  }
  let projects: AcceptedProjectLink[] = [];
  let projectUnavailable = false;
  let projectCapped = false;
  if (projectIds.length) {
    const result = await db.from('studio_projects')
      .select('id,source_enquiry_id').in('id', projectIds).limit(limit);
    const read = readRows<AcceptedProjectLink>(result, limit);
    projects = read.rows; projectUnavailable = read.unavailable; projectCapped = read.capped;
  }
  return {
    fees: mapAcceptedFees({ incomes: incomeRead.rows, bases: basisRead.rows, quotes, projects }),
    unavailable: incomeRead.unavailable || basisRead.unavailable || quoteUnavailable || projectUnavailable,
    capped: incomeRead.capped || basisRead.capped || quoteCapped || projectCapped
  };
}
