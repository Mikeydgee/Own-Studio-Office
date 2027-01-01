import type { sessionClient } from '../../lib/supabase';
import { loadAcceptedFees } from '../../lib/rollout/accepted-fees.ts';
import {
  basisForQuote, indexProposalBasis, resolveVat, type ProposalBasisRow
} from '../../lib/rollout/accepted-basis.ts';
import { reviewDebt, type CollectionInvoice, type CollectionStep } from '../../lib/rollout/f22-collections.ts';
import { mapAcceptedQuoteSchedules } from '../../lib/rollout/f24-reconciliation.ts';
import { anyUnhealthy, readRows, readOne } from '../../lib/rollout/reads.ts';
import { londonToday } from '../../lib/rollout/shared.ts';

type Db = Awaited<ReturnType<typeof sessionClient>>;

export async function loadMarginContext(db: Db, projectId: string, asOf: string) {
  const projectResult = await db.from('studio_projects')
    .select('id,title,source_enquiry_id').eq('id', projectId).maybeSingle();
  const projectRead = readOne<{ id: string; title: string; source_enquiry_id: string | null }>(projectResult);
  const enquiryId = projectRead.row?.source_enquiry_id ?? null;
  const [acceptedFees, entries, costs, plans, expenses, sourcing, variations] = await Promise.all([
    loadAcceptedFees(db, { projectId, ...(enquiryId ? { enquiryId } : {}) }),
    db.from('studio_time_entry').select('id,minutes,state').eq('project_id', projectId)
      .eq('state', 'confirmed').limit(500),
    db.from('studio_private_cost').select('entry_id,cost_pence,rate_pence,rate_version').limit(1000),
    db.from('studio_effort_plan').select('role,remaining_minutes,base_minutes,unapproved_minutes,as_of')
      .eq('project_id', projectId).limit(100),
    db.from('studio_expenses').select('id,amount_pence,vat_pence,status,voided_at,sourcing_item_id')
      .eq('project_id', projectId).limit(500),
    db.from('studio_sourcing_items').select('id,price_pence,quantity,status,voided_at,order_ref,committed_on')
      .eq('project_id', projectId).limit(500),
    db.from('studio_variation_impact')
      .select('id,variation_id,review_revision,project_id,price_delta_pence,no_charge,applied_at')
      .eq('project_id', projectId).limit(200)
  ]);
  const entriesRead = readRows<any>(entries, 500);
  const costsRead = readRows<any>(costs, 1000);
  const plansRead = readRows<any>(plans, 100);
  const expensesRead = readRows<any>(expenses, 500);
  const sourcingRead = readRows<any>(sourcing, 500);
  const variationsRead = readRows<any>(variations, 200);

  const costByEntry = new Map(costsRead.rows.map((row: any) => [row.entry_id, row]));
  const feeRows = acceptedFees.fees
    .filter((fee) => fee.projectId === projectId || (enquiryId !== null && fee.enquiryId === enquiryId));
  const fees = feeRows.map((fee) => ({
    id: fee.quoteId, status: 'accepted' as const, netPence: fee.netPence, evidenceRef: fee.evidenceRef
  }));
  // J-16: confirmed variations carry one impact row; pass their net price delta to F15.
  const variationRows = variationsRead.rows.map((row: any) => ({
    id: `${row.variation_id}:${row.review_revision}`,
    status: 'accepted' as const,
    netPence: Number.isSafeInteger(row.price_delta_pence) ? row.price_delta_pence : null,
    evidenceRef: `variation:${row.variation_id}:${row.review_revision}`
  }));
  const feeVat = feeRows.length ? {
    grossPence: feeRows.reduce((sum, fee) => sum + fee.grossPence, 0),
    vatPence: feeRows.reduce((sum, fee) => sum + fee.vatPence, 0),
    netPence: feeRows.reduce((sum, fee) => sum + fee.netPence, 0),
    bases: [...new Set(feeRows.map((fee) => fee.vatBasis))]
  } : null;
  const labour = entriesRead.rows.map((row: any) => {
    const cost: any = costByEntry.get(row.id);
    return cost
      ? { id: row.id, entryId: row.id, confirmedPence: cost.cost_pence, evidenceRef: `time:${row.id}` }
      : { id: row.id, entryId: row.id, minutes: row.minutes, hourlyRatePence: null, evidenceRef: `time:${row.id}` };
  });
  const rates = [...new Map(costsRead.rows.map((row: any) => [row.rate_version, {
    role: null, hourlyRatePence: row.rate_pence, rateVersion: row.rate_version
  }])).values()];
  const remainingPlans = plansRead.rows.map((row: any) => ({
    role: row.role, remainingMinutes: row.remaining_minutes,
    baseMinutes: row.base_minutes, unapprovedMinutes: row.unapproved_minutes
  }));
  const expenseRows = expensesRead.rows
    .filter((row: any) => !row.voided_at && row.status !== 'void')
    .map((row: any) => ({
      id: row.id, amountPence: Math.max(0, (row.amount_pence ?? 0) - (row.vat_pence ?? 0)),
      status: row.status, evidenceRef: `expense:${row.id}`
    }));
  const commitments = sourcingRead.rows
    .filter((row: any) => !row.voided_at && ['ordered', 'approved'].includes(String(row.status ?? '').toLowerCase()))
    .map((row: any) => ({
      id: row.id, orderRef: row.order_ref,
      orderedPence: (row.price_pence ?? 0) * (row.quantity ?? 1), invoicedPence: 0,
      evidenceRef: `sourcing:${row.id}`
    }));

  const unavailable = projectRead.unavailable || acceptedFees.unavailable
    || entriesRead.unavailable || costsRead.unavailable || plansRead.unavailable
    || expensesRead.unavailable || sourcingRead.unavailable || variationsRead.unavailable;
  const incomplete = unavailable || anyUnhealthy(acceptedFees, entriesRead, costsRead, plansRead, expensesRead, sourcingRead, variationsRead);
  return {
    project: projectRead.row,
    feeVat,
    variationCount: variationRows.length,
    context: {
      fees, variations: variationRows, labour, remainingPlans, rates, expenses: expenseRows, commitments,
      floorBps: 2000, sourceRefs: [`project:${projectId}`], asOfDate: asOf
    },
    unavailable,
    incomplete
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
  const anchorsRead = readRows<any>(anchors, 12);
  const schedulesRead = readRows<any>(schedules, 300);
  const incomesRead = readRows<any>(incomes, 500);
  const expensesRead = readRows<any>(expenses, 500);
  const sourcingRead = readRows<any>(sourcing, 500);
  const anchorRow = anchorsRead.rows[0] ?? null;
  const anchor = anchorRow ? {
    id: anchorRow.id, asOf: anchorRow.as_of, balancePence: anchorRow.balance_pence,
    reservePence: anchorRow.reserve_pence
  } : null;
  const invoices = incomesRead.rows.map((row: any) => ({
    id: row.id, reference: row.reference, customer: row.customer, description: row.notes,
    dueOn: row.due_on, issuedOn: row.issued_on, amountPence: row.amount_pence,
    paidPence: row.paid_pence, creditsPence: row.credit_pence, status: row.status,
    voided: Boolean(row.voided_at), projectId: row.project_id, amountIncludesVat: true,
    payments: (row.movements ?? []).map((movement: any) => ({
      amountPence: movement.amount_pence, effectiveOn: movement.effective_on,
      voided: false, kind: movement.kind
    }))
  }));
  const supplierObligations = sourcingRead.rows
    .filter((row: any) => !row.voided_at && String(row.status ?? '').toLowerCase() === 'ordered')
    .map((row: any) => ({
      id: row.id, sourceKey: `sourcing:${row.id}`, description: row.title,
      dueOn: row.expected_on ?? row.needed_on, amountPence: (row.price_pence ?? 0) * (row.quantity ?? 1),
      direction: 'out' as const, status: row.status, projectId: row.project_id
    }));
  const overheads = expensesRead.rows
    .filter((row: any) => !row.voided_at && ['committed', 'invoiced'].includes(String(row.status ?? '').toLowerCase()))
    .map((row: any) => ({
      id: row.id, sourceKey: `expense:${row.id}`, description: `${row.supplier ?? 'Expense'} ${row.reference ?? ''}`.trim(),
      dueOn: row.document_date, amountPence: row.amount_pence, direction: 'out' as const,
      status: row.status, projectId: row.project_id
    }));
  const obligations = schedulesRead.rows.map((row: any) => ({
    id: row.id, sourceKey: row.source_key, description: row.description, dueOn: row.due_on,
    amountPence: row.remaining_pence, direction: row.direction, status: row.scenario,
    projectId: row.project_id, pipeline: row.scenario === 'pipeline'
  }));
  const unavailable = anchorsRead.unavailable || schedulesRead.unavailable || incomesRead.unavailable
    || expensesRead.unavailable || sourcingRead.unavailable;
  const incomplete = unavailable || anyUnhealthy(anchorsRead, schedulesRead, incomesRead, expensesRead, sourcingRead);
  return {
    anchors: anchorsRead.rows, schedules: schedulesRead.rows, anchor,
    context: {
      anchor, invoices, supplierObligations, overheads, obligations,
      ledgerComplete: !incomplete
    },
    unavailable,
    incomplete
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
  const casesRead = readRows<any>(cases, 100);
  const stepsRead = readRows<any>(steps, 500);
  const incomesRead = readRows<any>(incomes, 300);
  const clientsRead = readRows<any>(clients, 500);
  const emailByName = new Map(clientsRead.rows.map((row: any) => [String(row.display_name ?? '').toLowerCase(), row.email]));
  const invoiceById = new Map(incomesRead.rows.map((row: any) => [row.id, row]));
  const rows = casesRead.rows.map((collectionCase: any) => {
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
    const caseSteps: CollectionStep[] = stepsRead.rows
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
  const unavailable = casesRead.unavailable || stepsRead.unavailable || incomesRead.unavailable || clientsRead.unavailable;
  const incomplete = unavailable || anyUnhealthy(casesRead, stepsRead, incomesRead, clientsRead);
  return { cases: rows, invoices: incomesRead.rows, unavailable, incomplete };
}

export async function loadReconcileContext(db: Db, period: string, cutoff: string) {
  const [incomes, expenses, sourcing, substitutions, anchors, promises, priorExceptions, basisRows, milestonePlans, milestoneItems] = await Promise.all([
    db.from('studio_income').select(`id,project_id,customer,reference,kind,status,amount_pence,paid_pence,credit_pence,
      issued_on,due_on,voided_at,accepted_quote_id,accepted_quote_version,accepted_milestone_sequence,
      quote:studio_quote_documents!studio_income_accepted_quote_id_fkey(id,enquiry_id,version,total_pence),
      movements:studio_income_movements!studio_income_movements_income_id_fkey(id,kind,amount_pence,effective_on,reverses_id)`)
      .limit(500),
    db.from('studio_expenses').select('id,project_id,sourcing_item_id,supplier,reference,document_date,paid_on,amount_pence,vat_pence,status,receipt_url,voided_at')
      .limit(500),
    db.from('studio_sourcing_items').select('id,project_id,title,price_pence,quantity,status,order_ref,committed_on,terms_revision,voided_at')
      .limit(500),
    db.from('studio_sourcing_substitutions').select('original_item,replacement_item,replacement_revision').limit(500),
    db.from('studio_cash_anchor').select('as_of,balance_pence').order('as_of', { ascending: false }).limit(500),
    db.from('studio_client_promises').select('id,project_id,title,due_on,state,evidence').limit(300),
    db.from('studio_finance_exception').select('rule,source_refs,state,material_hash,reviewer,expires_at,resolution_note')
      .order('updated_at', { ascending: false }).limit(500),
    db.from('studio_proposal_basis').select(`id,quote_id,quote_version,enquiry_id,project_id,line_trace,total_pence,state,
      supersedes_id,accepted_at,policy_id,
      policy:studio_service_policy!studio_proposal_basis_policy_id_fkey(vat_bps,tax_treatment,service)`)
      .eq('state', 'accepted').limit(500),
    db.from('studio_milestone_invoice_plans').select('quote_id,project_id,quote_version').limit(500),
    db.from('studio_milestone_invoice_items').select('quote_id,sequence,amount_pence,due_on').limit(500)
  ]);
  const incomesRead = readRows<any>(incomes, 500);
  const expensesRead = readRows<any>(expenses, 500);
  const sourcingRead = readRows<any>(sourcing, 500);
  const substitutionsRead = readRows<any>(substitutions, 500);
  const anchorsRead = readRows<any>(anchors, 500);
  const promisesRead = readRows<any>(promises, 300);
  const priorRead = readRows<any>(priorExceptions, 500);
  const basisRead = readRows<any>(basisRows, 500);
  const plansRead = readRows<any>(milestonePlans, 500);
  const itemsRead = readRows<any>(milestoneItems, 500);
  // Invoice VAT follows the accepted proposal basis revision recorded on the
  // invoice, never a later draft revision saved after acceptance.
  const basisIndex = indexProposalBasis(basisRead.rows as ProposalBasisRow[]);
  const invoices = incomesRead.rows.map((row: any) => {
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
      id: row.id, reference: row.reference, quoteId: row.accepted_quote_id ?? null,
      projectId: row.project_id, customer: row.customer,
      amountPence: row.amount_pence, issuedOn: row.issued_on, dueOn: row.due_on,
      status: row.status, voided: Boolean(row.voided_at),
      vatBps: vat && vat.vatBps !== null ? vat.vatBps : undefined,
      vatTreatment: vat && vat.vatTreatment !== 'unknown' ? vat.vatTreatment : undefined
    };
  });
  const payments = incomesRead.rows.flatMap((row: any) => (row.movements ?? []).map((movement: any) => ({
    id: movement.id, invoiceId: row.id, kind: movement.kind, amountPence: movement.amount_pence,
    effectiveOn: movement.effective_on, reference: row.reference, voided: false
  })));
  const substitutedBy = new Map<string, string>();
  for (const row of substitutionsRead.rows as Array<{ original_item?: string; replacement_item?: string }>) {
    if (row.original_item && row.replacement_item) substitutedBy.set(row.original_item, row.replacement_item);
  }
  const supplierOrders = sourcingRead.rows.map((row: any) => ({
    id: row.id, projectId: row.project_id, itemId: row.id, reference: row.order_ref,
    amountPence: (row.price_pence ?? 0) * (row.quantity ?? 1), revision: row.terms_revision,
    substitutedBy: substitutedBy.get(row.id) ?? null,
    substituted: false, voided: Boolean(row.voided_at), orderOn: row.committed_on
  }));
  const expenseRows = expensesRead.rows.map((row: any) => ({
    id: row.id, projectId: row.project_id, supplierOrderId: row.sourcing_item_id,
    reference: row.reference, amountPence: row.amount_pence, vatPence: row.vat_pence,
    receiptRef: row.receipt_url ? 'receipt' : null, receiptUrl: row.receipt_url,
    documentDate: row.document_date, status: row.status, voided: Boolean(row.voided_at)
  }));
  const periodStart = /^\d{4}-\d{2}$/.test(period) ? `${period}-01` : period;
  const usableAnchors = anchorsRead.rows
    .filter((row: any) => typeof row.as_of === 'string' && row.as_of <= cutoff)
    .sort((a: any, b: any) => String(b.as_of).localeCompare(String(a.as_of)));
  const openingRow = usableAnchors.find((row: any) => row.as_of <= periodStart) ?? usableAnchors[0] ?? null;
  const closingRow = openingRow ? usableAnchors.find((row: any) => row.as_of > openingRow.as_of) ?? null : null;
  const movementEnd = closingRow?.as_of ?? cutoff;
  const ledgerMovements = incomesRead.unavailable || expensesRead.unavailable || !openingRow ? undefined
    : [
      ...incomesRead.rows.flatMap((row: any) => (row.movements ?? []).flatMap((movement: any) => {
        const kind = String(movement.kind ?? '');
        const effectiveOn = typeof movement.effective_on === 'string' ? movement.effective_on : null;
        const amount = Number(movement.amount_pence);
        if (!effectiveOn || effectiveOn <= openingRow.as_of || effectiveOn > movementEnd || !Number.isFinite(amount)) return [];
        if (kind === 'credit') return [];
        return [{
          id: String(movement.id), sourceKey: `payment:${movement.id}`,
          amountPence: kind === 'refund' ? -amount : amount, effectiveOn, reference: row.reference ?? null
        }];
      })),
      ...expensesRead.rows.flatMap((row: any) => {
        if (row.voided_at || String(row.status ?? '').toLowerCase() !== 'paid') return [];
        const paidOn = typeof row.paid_on === 'string' ? row.paid_on : null;
        if (!paidOn || paidOn <= openingRow.as_of || paidOn > movementEnd) return [];
        return [{
          id: String(row.id), sourceKey: `expense:${row.id}`,
          amountPence: -Number(row.amount_pence ?? 0), effectiveOn: paidOn, reference: row.reference ?? null
        }];
      })
    ];
  const acceptedQuotes = mapAcceptedQuoteSchedules({
    incomes: incomesRead.rows, bases: basisRead.rows, plans: plansRead.rows, items: itemsRead.rows
  });
  const promiseRows = promisesRead.rows.map((row: any) => ({
    id: row.id, projectId: row.project_id, title: row.title, dueOn: row.due_on,
    state: row.state, evidenceRef: row.evidence ? 'evidence' : null
  }));
  const priorRowList = priorRead.rows;
  const prior = priorRowList.map((row: any) => {
    const refs = Array.isArray(row.source_refs) ? row.source_refs.map(String).sort() : [];
    return {
      rule: row.rule, canonicalKey: `${row.rule}:${refs.join('|')}`, state: row.state,
      materialHash: row.material_hash, reviewer: row.reviewer, expiresAt: row.expires_at,
      resolutionNote: row.resolution_note
    };
  });
  // Every source reports health; any read error or capped page makes the close provisional.
  const sourceHealth = {
    ledger: !incomesRead.unavailable && !incomesRead.capped,
    expenses: !expensesRead.unavailable && !expensesRead.capped,
    sourcing: !sourcingRead.unavailable && !sourcingRead.capped,
    anchors: !anchorsRead.unavailable && !anchorsRead.capped,
    promises: !promisesRead.unavailable && !promisesRead.capped,
    priorExceptions: !priorRead.unavailable && !priorRead.capped,
    acceptedQuotes: !basisRead.unavailable && !basisRead.capped && !plansRead.unavailable && !plansRead.capped
      && !itemsRead.unavailable && !itemsRead.capped
  };
  const unavailable = incomesRead.unavailable || expensesRead.unavailable || sourcingRead.unavailable
    || substitutionsRead.unavailable || anchorsRead.unavailable || promisesRead.unavailable
    || priorRead.unavailable || basisRead.unavailable || plansRead.unavailable || itemsRead.unavailable;
  const incomplete = Object.values(sourceHealth).some((available) => !available)
    || substitutionsRead.unavailable || substitutionsRead.capped;
  return {
    context: {
      invoices, payments, supplierOrders, expenses: expenseRows, acceptedQuotes,
      openingBalance: openingRow ? { asOf: openingRow.as_of, amountPence: openingRow.balance_pence } : null,
      closingBalancePence: closingRow ? Number(closingRow.balance_pence) : undefined,
      ledgerMovements,
      promises: promiseRows, priorExceptions: prior,
      sourceHealth,
      owner: true, now: `${cutoff}T12:00:00.000Z`
    },
    runs: [] as any[],
    unavailable,
    incomplete
  };
}
