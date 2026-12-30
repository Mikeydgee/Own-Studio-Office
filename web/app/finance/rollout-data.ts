import type { sessionClient } from '../../lib/supabase';
import { reviewDebt, type CollectionInvoice, type CollectionStep } from '../../lib/rollout/f22-collections.ts';
import {
  acceptedFeeLines, acceptedQuoteSchedules, acceptedIncomeRows, basisForQuote, indexProposalBasis, resolveVat,
  type AcceptedIncomeRow, type ProposalBasisRow
} from '../../lib/rollout/accepted-basis.ts';
import { londonToday } from '../../lib/rollout/shared.ts';

type Db = Awaited<ReturnType<typeof sessionClient>>;

type ErrorSource = { error?: unknown } | null | undefined;
export function sourceAvailable(...results: ErrorSource[]): boolean {
  return results.every((result) => !result?.error);
}
export function unavailableSources(entries: Array<[string, ErrorSource]>): string[] {
  return entries.filter(([, result]) => Boolean(result?.error)).map(([name]) => name);
}

const INCOME_ACCEPTED_SELECT = `id,project_id,customer,reference,kind,status,amount_pence,paid_pence,credit_pence,
  issued_on,due_on,voided_at,accepted_quote_id,accepted_quote_version,accepted_milestone_sequence,accepted_on,
  quote:studio_quote_documents!studio_income_accepted_quote_id_fkey(id,enquiry_id,version,total_pence)`;
const BASIS_SELECT = `quote_id,quote_version,enquiry_id,project_id,line_trace,total_pence,state,accepted_at,policy_id,
  policy:studio_service_policy!studio_proposal_basis_policy_id_fkey(vat_bps,tax_treatment,service)`;

export async function loadMarginContext(db: Db, projectId: string, asOf: string) {
  const project = await db.from('studio_projects')
    .select('id,title,source_enquiry_id').eq('id', projectId).maybeSingle();
  const [incomes, bases, entries, costs, plans, expenses, sourcing] = await Promise.all([
    db.from('studio_income').select(INCOME_ACCEPTED_SELECT).eq('project_id', projectId)
      .order('id', { ascending: true }).limit(200),
    db.from('studio_proposal_basis').select(BASIS_SELECT).eq('project_id', projectId)
      .order('quote_id', { ascending: true }).limit(200),
    db.from('studio_time_entry').select('id,minutes,state').eq('project_id', projectId)
      .eq('state', 'confirmed').order('id', { ascending: true }).limit(500),
    db.from('studio_private_cost').select('entry_id,cost_pence,rate_pence,rate_version').limit(1000),
    db.from('studio_effort_plan').select('role,remaining_minutes,base_minutes,unapproved_minutes,as_of')
      .eq('project_id', projectId).limit(100),
    db.from('studio_expenses').select('id,amount_pence,vat_pence,status,voided_at,sourcing_item_id')
      .eq('project_id', projectId).limit(500),
    db.from('studio_sourcing_items').select('id,price_pence,quantity,status,voided_at,order_ref,committed_on')
      .eq('project_id', projectId).limit(500)
  ]);

  // acceptedFeeLines/profile basis read only non-void ledger acceptance rows.
  const acceptedRows = acceptedIncomeRows((incomes.data ?? []) as AcceptedIncomeRow[]);
  const fees = acceptedFeeLines(acceptedRows, (bases.data ?? []) as ProposalBasisRow[], projectId);

  const costByEntry = new Map((costs.data ?? []).map((row: any) => [row.entry_id, row]));
  const labour = (entries.data ?? []).map((row: any) => {
    const cost: any = costByEntry.get(row.id);
    return cost
      ? { id: row.id, entryId: row.id, confirmedPence: cost.cost_pence, evidenceRef: `time:${row.id}` }
      : { id: row.id, entryId: row.id, minutes: row.minutes, hourlyRatePence: null, evidenceRef: `time:${row.id}` };
  });
  const rates = [...new Map((costs.data ?? []).map((row: any) => [row.rate_version, {
    role: null, hourlyRatePence: row.rate_pence, rateVersion: row.rate_version
  }])).values()];
  const remainingPlans = (plans.data ?? []).map((row: any) => ({
    role: row.role, remainingMinutes: row.remaining_minutes,
    baseMinutes: row.base_minutes, unapprovedMinutes: row.unapproved_minutes
  }));
  const expenseRows = (expenses.data ?? [])
    .filter((row: any) => !row.voided_at && row.status !== 'void')
    .map((row: any) => ({
      id: row.id, amountPence: Math.max(0, (row.amount_pence ?? 0) - (row.vat_pence ?? 0)),
      status: row.status, evidenceRef: `expense:${row.id}`
    }));
  const commitments = (sourcing.data ?? [])
    .filter((row: any) => !row.voided_at && ['ordered', 'approved'].includes(String(row.status ?? '').toLowerCase()))
    .map((row: any) => ({
      id: row.id, orderRef: row.order_ref,
      orderedPence: (row.price_pence ?? 0) * (row.quantity ?? 1), invoicedPence: 0,
      evidenceRef: `sourcing:${row.id}`
    }));

  const sourceHealth = {
    project: sourceAvailable(project),
    accepted: sourceAvailable(incomes, bases),
    labour: sourceAvailable(entries, costs),
    plans: sourceAvailable(plans),
    expenses: sourceAvailable(expenses),
    sourcing: sourceAvailable(sourcing)
  };

  return {
    project: project.data ?? null,
    sourceHealth,
    unavailable: unavailableSources([
      ['project', project], ['accepted income', incomes], ['proposal basis', bases],
      ['time entries', entries], ['private costs', costs], ['effort plans', plans],
      ['expenses', expenses], ['sourcing', sourcing]
    ]),
    context: {
      fees, labour, remainingPlans, rates, expenses: expenseRows, commitments,
      floorBps: 2000, sourceRefs: [`project:${projectId}`], asOfDate: asOf
    }
  };
}

export async function loadCashData(db: Db) {
  const [anchors, schedules, incomes, expenses, sourcing] = await Promise.all([
    db.from('studio_cash_anchor').select('*').order('as_of', { ascending: false }).limit(12),
    db.from('studio_cash_schedule').select('*').order('due_on', { ascending: true }).limit(300),
    db.from('studio_income').select(`id,project_id,customer,reference,kind,status,amount_pence,paid_pence,credit_pence,undated_pence,
      issued_on,due_on,paid_on,notes,voided_at,
      movements:studio_income_movements!studio_income_movements_income_id_fkey(id,kind,amount_pence,effective_on,evidence,reverses_id)`)
      .order('due_on', { ascending: true }).limit(500),
    db.from('studio_expenses').select('id,project_id,supplier,reference,document_date,amount_pence,status,voided_at')
      .order('document_date', { ascending: true }).limit(500),
    db.from('studio_sourcing_items').select('id,project_id,title,price_pence,quantity,status,expected_on,needed_on,voided_at')
      .order('needed_on', { ascending: true }).limit(500)
  ]);
  const anchorRow = (anchors.data ?? [])[0] ?? null;
  const anchor = anchorRow ? {
    id: anchorRow.id, asOf: anchorRow.as_of, balancePence: anchorRow.balance_pence,
    reservePence: anchorRow.reserve_pence
  } : null;
  const invoices = (incomes.data ?? []).map((row: any) => ({
    id: row.id, reference: row.reference, customer: row.customer, description: row.notes,
    dueOn: row.due_on, issuedOn: row.issued_on, amountPence: row.amount_pence,
    paidPence: row.paid_pence, creditsPence: row.credit_pence, status: row.status,
    voided: Boolean(row.voided_at), projectId: row.project_id, amountIncludesVat: true,
    payments: (row.movements ?? []).map((movement: any) => ({
      amountPence: movement.amount_pence, effectiveOn: movement.effective_on,
      voided: false, kind: movement.kind
    }))
  }));
  const supplierObligations = (sourcing.data ?? [])
    .filter((row: any) => !row.voided_at && String(row.status ?? '').toLowerCase() === 'ordered')
    .map((row: any) => ({
      id: row.id, sourceKey: `sourcing:${row.id}`, description: row.title,
      dueOn: row.expected_on ?? row.needed_on, amountPence: (row.price_pence ?? 0) * (row.quantity ?? 1),
      direction: 'out' as const, status: row.status, projectId: row.project_id
    }));
  const overheads = (expenses.data ?? [])
    .filter((row: any) => !row.voided_at && ['committed', 'invoiced'].includes(String(row.status ?? '').toLowerCase()))
    .map((row: any) => ({
      id: row.id, sourceKey: `expense:${row.id}`, description: `${row.supplier ?? 'Expense'} ${row.reference ?? ''}`.trim(),
      dueOn: row.document_date, amountPence: row.amount_pence, direction: 'out' as const,
      status: row.status, projectId: row.project_id
    }));
  const obligations = (schedules.data ?? []).map((row: any) => ({
    id: row.id, sourceKey: row.source_key, description: row.description, dueOn: row.due_on,
    amountPence: row.remaining_pence, direction: row.direction, status: row.scenario,
    projectId: row.project_id, pipeline: row.scenario === 'pipeline'
  }));
  const complete = sourceAvailable(anchors, schedules, incomes, expenses, sourcing);
  return {
    anchors: anchors.data ?? [], schedules: schedules.data ?? [], anchor,
    sourceHealth: {
      anchors: sourceAvailable(anchors), schedules: sourceAvailable(schedules),
      ledger: sourceAvailable(incomes, expenses, sourcing)
    },
    context: {
      anchor, invoices, supplierObligations, overheads, obligations,
      ledgerComplete: complete
    }
  };
}

export async function loadCollectionsData(db: Db, today = londonToday()) {
  const [cases, steps, incomes, clients] = await Promise.all([
    db.from('studio_collection_case').select('*').order('updated_at', { ascending: false }).limit(100),
    db.from('studio_collection_step').select('*').order('created_at', { ascending: false }).limit(500),
    db.from('studio_income').select(`id,project_id,customer,reference,kind,status,amount_pence,paid_pence,credit_pence,
      issued_on,due_on,voided_at,
      movements:studio_income_movements!studio_income_movements_income_id_fkey(id,kind,amount_pence,effective_on,reverses_id)`)
      .order('due_on', { ascending: true }).limit(300),
    db.from('studio_clients').select('display_name,email').limit(500)
  ]);
  const emailByName = new Map((clients.data ?? []).map((row: any) => [String(row.display_name ?? '').toLowerCase(), row.email]));
  const invoiceById = new Map((incomes.data ?? []).map((row: any) => [row.id, row]));
  const rows = (cases.data ?? []).map((collectionCase: any) => {
    const raw: any = invoiceById.get(collectionCase.invoice_id);
    const invoice: CollectionInvoice | null = raw ? {
      id: raw.id, reference: raw.reference, customerName: raw.customer,
      customerEmail: emailByName.get(String(raw.customer ?? '').toLowerCase()) ?? null,
      issuedOn: raw.issued_on, dueOn: raw.due_on, amountPence: raw.amount_pence,
      paidPence: raw.paid_pence, creditsPence: raw.credit_pence, status: raw.status,
      voided: Boolean(raw.voided_at), projectId: raw.project_id,
      balanceVersion: collectionCase.balance_version,
      payments: (raw.movements ?? []).map((movement: any) => ({
        amountPence: movement.amount_pence, effectiveOn: movement.effective_on, kind: movement.kind
      })),
      disputed: collectionCase.status === 'disputed',
      paymentPlan: collectionCase.status === 'payment_plan',
      hold: collectionCase.status === 'hold', holdReason: collectionCase.hold_reason
    } : null;
    const caseSteps: CollectionStep[] = (steps.data ?? [])
      .filter((step: any) => step.case_id === collectionCase.id)
      .map((step: any) => ({
        id: step.id, caseId: step.case_id, invoiceId: collectionCase.invoice_id,
        checkpoint: step.checkpoint, balanceVersion: step.balance_version,
        outcome: step.outcome, sentAt: step.sent_at, recipient: step.recipient, draftRef: step.draft_ref
      }));
    const review = invoice
      ? reviewDebt(collectionCase.invoice_id, collectionCase.balance_version, today, {
        invoice, sentStages: caseSteps, mode: 'review'
      })
      : null;
    return { collectionCase, invoice, steps: caseSteps, review };
  });
  return {
    cases: rows, invoices: incomes.data ?? [],
    sourceHealth: {
      cases: sourceAvailable(cases), steps: sourceAvailable(steps),
      ledger: sourceAvailable(incomes), clients: sourceAvailable(clients)
    },
    unavailable: unavailableSources([
      ['collection cases', cases], ['collection steps', steps], ['income ledger', incomes], ['client contacts', clients]
    ])
  };
}

export async function loadReconcileContext(db: Db, period: string, cutoff: string) {
  const periodStart = /^\d{4}-\d{2}$/.test(period) ? `${period}-01` : cutoff;
  const [incomes, bases, expenses, sourcing, substitutions, anchors, promises, priorExceptions] = await Promise.all([
    db.from('studio_income').select(`${INCOME_ACCEPTED_SELECT},
      movements:studio_income_movements!studio_income_movements_income_id_fkey(id,kind,amount_pence,effective_on,reverses_id)`)
      .order('id', { ascending: true }).limit(1000),
    db.from('studio_proposal_basis').select(BASIS_SELECT).order('quote_id', { ascending: true }).limit(1000),
    db.from('studio_expenses').select('id,project_id,sourcing_item_id,supplier,reference,document_date,amount_pence,vat_pence,status,receipt_url,voided_at')
      .order('id', { ascending: true }).limit(1000),
    db.from('studio_sourcing_items').select('id,project_id,title,price_pence,quantity,status,order_ref,committed_on,terms_revision,voided_at')
      .order('id', { ascending: true }).limit(1000),
    db.from('studio_sourcing_substitutions').select('original_item,replacement_item,replacement_revision').limit(500),
    db.from('studio_cash_anchor').select('as_of,balance_pence').lte('as_of', cutoff).order('as_of', { ascending: false }).limit(12),
    db.from('studio_client_promises').select('id,project_id,title,due_on,state,evidence').order('id', { ascending: true }).limit(500),
    db.from('studio_finance_exception').select('rule,source_refs,state,material_hash,reviewer,expires_at,resolution_note')
      .order('updated_at', { ascending: false }).limit(1000)
  ]);

  const incomeRows = (incomes.data ?? []) as Array<AcceptedIncomeRow & { movements?: any[] }>;
  const basisRows = (bases.data ?? []) as ProposalBasisRow[];
  const basisIndex = indexProposalBasis(basisRows);

  const invoices = incomeRows.map((row: any) => {
    // Use the accepted basis revision recorded on the invoice, never a later
    // revision that was saved after acceptance.
    const agreedVersion = Number.isInteger(row.accepted_quote_version)
      ? Number(row.accepted_quote_version)
      : Number.isInteger(row.quote?.version) ? Number(row.quote.version) : undefined;
    const basis = row.accepted_quote_id
      ? basisForQuote(basisIndex, String(row.accepted_quote_id), agreedVersion)
      : null;
    const vat = basis && Number.isSafeInteger(row.amount_pence)
      ? resolveVat(Number(row.amount_pence), basis)
      : null;
    return {
      id: row.id, reference: row.reference, projectId: row.project_id, customer: row.customer,
      quoteId: row.accepted_quote_id ?? null,
      amountPence: row.amount_pence,
      vatBps: vat?.vatBps ?? undefined,
      vatTreatment: basis ? vat?.vatTreatment ?? 'unknown' : undefined,
      issuedOn: row.issued_on, dueOn: row.due_on, status: row.status, voided: Boolean(row.voided_at)
    };
  });
  const payments = incomeRows.flatMap((row: any) => (row.movements ?? []).map((movement: any) => ({
    id: movement.id, invoiceId: row.id, creditId: movement.credit_id ?? null,
    kind: movement.kind, amountPence: movement.amount_pence,
    effectiveOn: movement.effective_on, reference: row.reference, voided: false
  })));
  const acceptedQuotes = acceptedQuoteSchedules(incomeRows, basisRows);

  const substitutedBy = new Map<string, string>();
  for (const row of (substitutions.data ?? []) as Array<{ original_item?: string; replacement_item?: string }>) {
    if (row.original_item && row.replacement_item) substitutedBy.set(row.original_item, row.replacement_item);
  }
  const supplierOrders = (sourcing.data ?? []).map((row: any) => ({
    id: row.id, projectId: row.project_id, itemId: row.id, reference: row.order_ref,
    amountPence: (row.price_pence ?? 0) * (row.quantity ?? 1), revision: row.terms_revision,
    substitutedBy: substitutedBy.get(row.id) ?? null,
    substituted: false,
    voided: Boolean(row.voided_at), orderOn: row.committed_on
  }));
  const expenseRows = (expenses.data ?? []).map((row: any) => {
    const amount = Number(row.amount_pence ?? 0);
    const vat = Number(row.vat_pence ?? 0);
    const net = Math.max(0, amount - vat);
    const vatBps = vat === 0 ? 0 : net > 0 ? Math.round((vat * 10_000) / net) : null;
    return {
      id: row.id, projectId: row.project_id, supplierOrderId: row.sourcing_item_id,
      reference: row.reference, amountPence: amount, vatPence: vat,
      vatBps: vatBps !== null && vatBps >= 0 && vatBps <= 10_000 ? vatBps : undefined,
      vatTreatment: vatBps === 0 ? 'zero' : vatBps === 2000 ? 'standard' : undefined,
      receiptRef: row.receipt_url ? 'receipt' : null, receiptUrl: row.receipt_url,
      documentDate: row.document_date, status: row.status, voided: Boolean(row.voided_at)
    };
  });
  const anchorRows = (anchors.data ?? []) as Array<{ as_of: string; balance_pence: number }>;
  const anchorAtOrBefore = (date: string) => anchorRows.find((row) => row.as_of <= date) ?? null;
  const closingAnchor = anchorAtOrBefore(cutoff);
  const openingAnchor = anchorAtOrBefore(periodStart);
  const ledgerMovements = incomeRows.flatMap((row: any) =>
    (row.voided_at || String(row.status ?? '').toLowerCase() === 'void' ? [] : (row.movements ?? []))
      .filter((movement: any) => typeof movement.effective_on === 'string' && movement.effective_on <= cutoff
        && movement.effective_on >= periodStart && ['payment', 'reconciled_payment', 'refund'].includes(String(movement.kind)))
      .map((movement: any) => ({
        id: movement.id,
        sourceKey: `income:${row.id}`,
        amountPence: movement.kind === 'refund' ? -Math.abs(movement.amount_pence) : Math.abs(movement.amount_pence),
        effectiveOn: movement.effective_on,
        reference: row.reference ?? null
      })));
  const closingBalancePence = closingAnchor && (!openingAnchor || closingAnchor.as_of > openingAnchor.as_of)
    ? closingAnchor.balance_pence : undefined;

  const promiseRows = (promises.data ?? []).map((row: any) => ({
    id: row.id, projectId: row.project_id, title: row.title, dueOn: row.due_on,
    state: row.state, evidenceRef: row.evidence ? 'evidence' : null
  }));
  const priorRowList = (priorExceptions.data ?? []);
  const prior = priorRowList.map((row: any) => {
    const refs = Array.isArray(row.source_refs) ? row.source_refs.map(String).sort() : [];
    return {
      rule: row.rule, canonicalKey: `${row.rule}:${refs.join('|')}`, state: row.state,
      materialHash: row.material_hash, reviewer: row.reviewer, expiresAt: row.expires_at,
      resolutionNote: row.resolution_note
    };
  });
  const sourceHealth = {
    ledger: sourceAvailable(incomes) && incomeRows.length < 1000,
    movements: sourceAvailable(incomes) && incomeRows.length < 1000,
    accepted: sourceAvailable(incomes, bases) && incomeRows.length < 1000 && basisRows.length < 1000,
    quotes: sourceAvailable(incomes, bases),
    expenses: sourceAvailable(expenses) && (expenses.data ?? []).length < 1000,
    sourcing: sourceAvailable(sourcing) && (sourcing.data ?? []).length < 1000,
    substitutions: sourceAvailable(substitutions),
    anchors: sourceAvailable(anchors),
    promises: sourceAvailable(promises),
    priorExceptions: sourceAvailable(priorExceptions) && priorRowList.length < 1000
  };
  return {
    context: {
      invoices, payments, supplierOrders, expenses: expenseRows,
      acceptedQuotes,
      openingBalance: openingAnchor ? { asOf: openingAnchor.as_of, amountPence: openingAnchor.balance_pence } : null,
      closingBalancePence,
      ledgerMovements,
      promises: promiseRows, priorExceptions: prior,
      sourceHealth,
      owner: true, now: `${cutoff}T12:00:00.000Z`
    },
    sourceHealth,
    unavailable: unavailableSources([
      ['income ledger', incomes], ['proposal basis', bases], ['expenses', expenses],
      ['sourcing', sourcing], ['substitutions', substitutions], ['cash anchors', anchors],
      ['promises', promises], ['prior exceptions', priorExceptions]
    ]),
    runs: [] as any[]
  };
}
