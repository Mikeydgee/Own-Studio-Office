import type { FeeLine } from './f15-margin.ts';
import type { AcceptedQuoteSchedule } from './f24-reconciliation.ts';
import type { AttributionAcceptedQuote } from './f28-attribution.ts';

/**
 * Accepted-work evidence lives on the ledger: a non-void invoice row with an
 * accepted quote reference (and optional milestone sequence), paired with the
 * stored proposal basis (line trace + pricing policy) for net/VAT split.
 * `studio_quote_documents.status` can never hold 'accepted', so it must not be
 * used as an acceptance source.
 */
export interface AcceptedIncomeRow {
  id: string;
  project_id?: string | null;
  customer?: string | null;
  reference?: string | null;
  kind?: string | null;
  status?: string | null;
  amount_pence?: number | null;
  voided_at?: string | null;
  accepted_quote_id?: string | null;
  accepted_quote_version?: number | null;
  accepted_milestone_sequence?: number | null;
  accepted_on?: string | null;
  quote?: {
    id?: string | null;
    enquiry_id?: string | null;
    version?: number | null;
    total_pence?: number | null;
  } | null;
}

export interface ProposalBasisRow {
  quote_id?: string | null;
  quote_version?: number | null;
  enquiry_id?: string | null;
  project_id?: string | null;
  line_trace?: unknown;
  total_pence?: number | null;
  state?: string | null;
  accepted_at?: string | null;
  policy_id?: string | null;
  policy?: { vat_bps?: number | null; tax_treatment?: string | null; service?: string | null } | null;
}

export interface VatResolution {
  netPence: number | null;
  vatPence: number | null;
  vatBps: number | null;
  vatTreatment: string;
}

export interface AcceptedObligation {
  incomeId: string | null;
  quoteId: string;
  revision: number;
  grossPence: number;
  netPence: number | null;
  vatPence: number | null;
  vatBps: number | null;
  vatTreatment: string;
  projectId: string | null;
  enquiryId: string | null;
  acceptedOn: string | null;
  incomeReference: string | null;
  evidenceRef: string;
}

const wholeNonNegative = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;

export function grossToNetPence(grossPence: number, vatBps: number): number {
  if (!wholeNonNegative(grossPence) || !Number.isInteger(vatBps) || vatBps < 0 || vatBps > 10_000) return grossPence;
  return Math.round((grossPence * 10_000) / (10_000 + vatBps));
}

function lineTraceTotals(trace: unknown): { net: number; vat: number; bps: number[] } | null {
  if (!Array.isArray(trace) || trace.length === 0) return null;
  let net = 0;
  let vat = 0;
  const bps: number[] = [];
  for (const item of trace) {
    if (!item || typeof item !== 'object') return null;
    const row = item as Record<string, unknown>;
    if (!wholeNonNegative(row.netPence) || !wholeNonNegative(row.vatPence)) return null;
    if (!Number.isInteger(row.vatBps) || (row.vatBps as number) < 0 || (row.vatBps as number) > 10_000) return null;
    net += row.netPence;
    vat += row.vatPence;
    if (!bps.includes(row.vatBps as number)) bps.push(row.vatBps as number);
  }
  return { net, vat, bps: bps.sort((a, b) => a - b) };
}

/** Split a VAT-inclusive gross amount using the stored basis, never guessing. */
export function resolveVat(grossPence: number, basis?: ProposalBasisRow | null): VatResolution {
  if (!wholeNonNegative(grossPence)) {
    return { netPence: null, vatPence: null, vatBps: null, vatTreatment: 'unknown' };
  }
  const trace = lineTraceTotals(basis?.line_trace);
  if (trace && trace.net + trace.vat === grossPence) {
    return {
      netPence: trace.net,
      vatPence: trace.vat,
      vatBps: trace.bps.length === 1 ? trace.bps[0] : null,
      vatTreatment: trace.bps.length === 1 && trace.bps[0] === 0 ? 'zero' : 'standard'
    };
  }
  const treatment = String(basis?.policy?.tax_treatment ?? '').toLowerCase();
  const policyBps = basis?.policy?.vat_bps;
  const bpsCandidate = Number.isInteger(policyBps) && (policyBps as number) >= 0 && (policyBps as number) <= 10_000
    ? policyBps as number
    : trace && trace.bps.length === 1 ? trace.bps[0] : null;
  if (bpsCandidate !== null && ['standard', 'zero', 'exempt'].includes(treatment)) {
    const net = grossToNetPence(grossPence, bpsCandidate);
    return { netPence: net, vatPence: grossPence - net, vatBps: bpsCandidate, vatTreatment: treatment };
  }
  if (bpsCandidate !== null && trace) {
    const net = grossToNetPence(grossPence, bpsCandidate);
    return {
      netPence: net, vatPence: grossPence - net, vatBps: bpsCandidate,
      vatTreatment: bpsCandidate === 0 ? 'zero' : 'standard'
    };
  }
  return { netPence: null, vatPence: null, vatBps: null, vatTreatment: 'unknown' };
}

function cleanDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  if (Number.isFinite(Date.parse(text))) return new Date(text).toISOString().slice(0, 10);
  return null;
}

/** Non-void ledger invoices that carry an accepted quote reference, one per quote. */
export function acceptedIncomeRows(rows: readonly AcceptedIncomeRow[]): AcceptedIncomeRow[] {
  const seen = new Set<string>();
  const result: AcceptedIncomeRow[] = [];
  for (const row of rows) {
    if (!row || !row.accepted_quote_id) continue;
    if (row.voided_at || String(row.status ?? '').toLowerCase() === 'void') continue;
    if (row.kind && row.kind !== 'invoice') continue;
    if (!wholeNonNegative(row.amount_pence)) continue;
    if (seen.has(row.accepted_quote_id)) continue;
    seen.add(row.accepted_quote_id);
    result.push(row);
  }
  return result;
}

export function indexProposalBasis(rows: readonly ProposalBasisRow[]): {
  byQuoteVersion: Map<string, ProposalBasisRow>;
  byQuote: Map<string, ProposalBasisRow>;
} {
  const byQuoteVersion = new Map<string, ProposalBasisRow>();
  const byQuote = new Map<string, ProposalBasisRow>();
  for (const row of rows) {
    if (!row?.quote_id) continue;
    const version = Number.isInteger(row.quote_version) ? Number(row.quote_version) : 1;
    byQuoteVersion.set(`${row.quote_id}:${version}`, row);
    const prior = byQuote.get(row.quote_id);
    const priorVersion = prior && Number.isInteger(prior.quote_version) ? Number(prior.quote_version) : 0;
    if (!prior || version >= priorVersion) byQuote.set(row.quote_id, row);
  }
  return { byQuoteVersion, byQuote };
}

export function basisForQuote(
  index: ReturnType<typeof indexProposalBasis>,
  quoteId: string,
  version?: number | null
): ProposalBasisRow | null {
  if (Number.isInteger(version)) {
    const exact = index.byQuoteVersion.get(`${quoteId}:${version}`);
    if (exact) return exact;
  }
  return index.byQuote.get(quoteId) ?? null;
}

/**
 * Accepted work from income rows plus accepted proposal bases that still lack
 * an invoice (so reconciliation can flag `quote_missing_invoice`).
 */
export function acceptedObligations(
  incomeRows: readonly AcceptedIncomeRow[],
  basisRows: readonly ProposalBasisRow[] = []
): AcceptedObligation[] {
  const index = indexProposalBasis(basisRows);
  const obligations: AcceptedObligation[] = [];
  for (const row of acceptedIncomeRows(incomeRows)) {
    const quoteId = String(row.accepted_quote_id);
    const revision = Number.isInteger(row.accepted_quote_version)
      ? Number(row.accepted_quote_version)
      : Number.isInteger(row.quote?.version) ? Number(row.quote?.version) : 1;
    const basis = basisForQuote(index, quoteId, revision);
    const gross = Number(row.amount_pence);
    const vat = resolveVat(gross, basis);
    obligations.push({
      incomeId: row.id,
      quoteId,
      revision,
      grossPence: gross,
      netPence: vat.netPence,
      vatPence: vat.vatPence,
      vatBps: vat.vatBps,
      vatTreatment: vat.vatTreatment,
      projectId: row.project_id ?? basis?.project_id ?? null,
      enquiryId: row.quote?.enquiry_id ?? basis?.enquiry_id ?? null,
      acceptedOn: cleanDate(row.accepted_on) ?? cleanDate(basis?.accepted_at),
      incomeReference: row.reference ?? null,
      evidenceRef: `accepted:${row.id}:quote:${quoteId}:v${revision}`
    });
  }
  const covered = new Set(obligations.map((row) => row.quoteId));
  for (const basis of basisRows) {
    if (!basis?.quote_id || String(basis.state ?? '').toLowerCase() !== 'accepted') continue;
    if (covered.has(basis.quote_id)) continue;
    covered.add(basis.quote_id);
    const gross = wholeNonNegative(basis.total_pence) ? basis.total_pence : 0;
    if (gross <= 0) continue;
    const vat = resolveVat(gross, basis);
    const revision = Number.isInteger(basis.quote_version) ? Number(basis.quote_version) : 1;
    obligations.push({
      incomeId: null,
      quoteId: basis.quote_id,
      revision,
      grossPence: gross,
      netPence: vat.netPence,
      vatPence: vat.vatPence,
      vatBps: vat.vatBps,
      vatTreatment: vat.vatTreatment,
      projectId: basis.project_id ?? null,
      enquiryId: basis.enquiry_id ?? null,
      acceptedOn: cleanDate(basis.accepted_at),
      incomeReference: null,
      evidenceRef: `accepted-basis:${basis.quote_id}:v${revision}`
    });
  }
  return obligations;
}

/** One accepted fee line per accepted quote, net/VAT separated. */
export function acceptedFeeLines(
  incomeRows: readonly AcceptedIncomeRow[],
  basisRows: readonly ProposalBasisRow[] = [],
  projectId?: string | null
): FeeLine[] {
  const rows = acceptedIncomeRows(incomeRows);
  const index = indexProposalBasis(basisRows);
  return rows
    .filter((row) => !projectId || row.project_id === projectId || basisForQuote(index, String(row.accepted_quote_id))?.project_id === projectId)
    .map((row) => {
      const quoteId = String(row.accepted_quote_id);
      const revision = Number.isInteger(row.accepted_quote_version)
        ? Number(row.accepted_quote_version)
        : Number.isInteger(row.quote?.version) ? Number(row.quote?.version) : 1;
      const basis = basisForQuote(index, quoteId, revision);
      const gross = Number(row.amount_pence);
      const vat = resolveVat(gross, basis);
      return {
        id: quoteId,
        status: 'accepted' as const,
        accepted: true,
        netPence: vat.netPence,
        grossPence: gross,
        vatBps: vat.vatBps,
        revision,
        evidenceRef: `accepted:${row.id}:quote:${quoteId}:v${revision}`
      };
    });
}

/** Accepted quote schedules for month-end reconciliation. */
export function acceptedQuoteSchedules(
  incomeRows: readonly AcceptedIncomeRow[],
  basisRows: readonly ProposalBasisRow[] = []
): AcceptedQuoteSchedule[] {
  const index = indexProposalBasis(basisRows);
  const schedules: AcceptedQuoteSchedule[] = [];
  const groups = new Map<string, AcceptedIncomeRow[]>();
  for (const row of acceptedIncomeRows(incomeRows)) {
    const quoteId = String(row.accepted_quote_id);
    const list = groups.get(quoteId) ?? [];
    list.push(row);
    groups.set(quoteId, list);
  }
  for (const [quoteId, rows] of groups) {
    const first = rows[0];
    const revision = Number.isInteger(first.accepted_quote_version)
      ? Number(first.accepted_quote_version)
      : Number.isInteger(first.quote?.version) ? Number(first.quote?.version) : 1;
    const basis = basisForQuote(index, quoteId, revision);
    const milestones = rows
      .filter((row) => Number.isInteger(row.accepted_milestone_sequence))
      .map((row) => ({
        id: `${quoteId}:${row.accepted_milestone_sequence}`,
        sequence: Number(row.accepted_milestone_sequence),
        amountPence: Number(row.amount_pence),
        invoiceId: row.id
      }))
      .sort((a, b) => a.sequence - b.sequence);
    schedules.push({
      id: quoteId,
      projectId: first.project_id ?? basis?.project_id ?? null,
      acceptedVersion: revision,
      acceptedValuePence: rows.reduce((sum, row) => sum + Number(row.amount_pence), 0),
      milestones: milestones.length ? milestones : undefined
    });
  }
  for (const basis of basisRows) {
    if (!basis?.quote_id || String(basis.state ?? '').toLowerCase() !== 'accepted') continue;
    if (groups.has(basis.quote_id)) continue;
    const gross = wholeNonNegative(basis.total_pence) ? basis.total_pence : 0;
    if (gross <= 0) continue;
    schedules.push({
      id: basis.quote_id,
      projectId: basis.project_id ?? null,
      acceptedVersion: Number.isInteger(basis.quote_version) ? Number(basis.quote_version) : 1,
      acceptedValuePence: gross,
      milestones: undefined
    });
  }
  return schedules;
}

/** Accepted quotes for F28 attribution, net fees only. */
export function attributionAcceptedQuotes(
  incomeRows: readonly AcceptedIncomeRow[],
  basisRows: readonly ProposalBasisRow[] = []
): { quotes: AttributionAcceptedQuote[]; vatComplete: boolean } {
  const obligations = acceptedObligations(incomeRows, basisRows);
  let vatComplete = true;
  const quotes: AttributionAcceptedQuote[] = [];
  for (const row of obligations) {
    if (!row.enquiryId) continue;
    if (row.netPence === null) vatComplete = false;
    quotes.push({
      id: row.quoteId,
      quoteId: row.quoteId,
      enquiryId: row.enquiryId,
      revision: row.revision,
      status: 'accepted',
      accepted: true,
      acceptedAt: row.acceptedOn,
      netFeePence: row.netPence ?? 0,
      voided: false
    });
  }
  return { quotes, vatComplete };
}
