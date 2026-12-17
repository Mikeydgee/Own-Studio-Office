import type { sessionClient } from '../../lib/supabase';
import { reviewDebt, type CollectionInvoice, type CollectionStep } from '../../lib/rollout/f22-collections';
import { londonToday } from '../../lib/rollout/shared';

type Db = Awaited<ReturnType<typeof sessionClient>>;

export async function loadMarginContext(db: Db, projectId: string, asOf: string) {
  const project = await db.from('studio_projects')
    .select('id,title,source_enquiry_id').eq('id', projectId).maybeSingle();
  const enquiryId = project.data?.source_enquiry_id ?? null;
  const [quotes, entries, costs, plans, expenses, sourcing] = await Promise.all([
    enquiryId
      ? db.from('studio_quote_documents').select('id,version,total_pence,status,line_items,sent_on')
        .eq('enquiry_id', enquiryId).order('version', { ascending: false }).limit(20)
      : Promise.resolve({ data: [], error: null }),
    db.from('studio_time_entry').select('id,minutes,state').eq('project_id', projectId)
      .eq('state', 'confirmed').limit(500),
    db.from('studio_private_cost').select('entry_id,cost_pence,rate_pence,rate_version').limit(1000),
    db.from('studio_effort_plan').select('role,remaining_minutes,base_minutes,unapproved_minutes,as_of')
      .eq('project_id', projectId).limit(100),
    db.from('studio_expenses').select('id,amount_pence,vat_pence,status,voided_at,sourcing_item_id')
      .eq('project_id', projectId).limit(500),
    db.from('studio_sourcing_items').select('id,price_pence,quantity,status,voided_at,order_ref,committed_on')
      .eq('project_id', projectId).limit(500)
  ]);

  const costByEntry = new Map((costs.data ?? []).map((row: any) => [row.entry_id, row]));
  const fees = (quotes.data ?? [])
    .filter((row: any) => ['accepted', 'won'].includes(String(row.status ?? '').toLowerCase()))
    .map((row: any) => ({
      id: row.id, status: 'accepted' as const, netPence: row.total_pence,
      evidenceRef: `quote:${row.id}:v${row.version}`
    }));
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

  return {
    project: project.data ?? null,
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
  return {
    anchors: anchors.data ?? [], schedules: schedules.data ?? [], anchor,
    context: {
      anchor, invoices, supplierObligations, overheads, obligations,
      ledgerComplete: !incomes.error && !expenses.error && !sourcing.error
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
  return { cases: rows, invoices: incomes.data ?? [] };
}

export async function loadReconcileContext(db: Db, period: string, cutoff: string) {
  const [incomes, expenses, sourcing, anchors, promises, priorExceptions] = await Promise.all([
    db.from('studio_income').select(`id,project_id,customer,reference,kind,status,amount_pence,paid_pence,credit_pence,
      issued_on,due_on,voided_at,
      movements:studio_income_movements!studio_income_movements_income_id_fkey(id,kind,amount_pence,effective_on,reverses_id)`)
      .limit(500),
    db.from('studio_expenses').select('id,project_id,sourcing_item_id,supplier,reference,document_date,amount_pence,vat_pence,status,receipt_url,voided_at')
      .limit(500),
    db.from('studio_sourcing_items').select('id,project_id,title,price_pence,quantity,status,order_ref,committed_on,terms_revision,voided_at')
      .limit(500),
    db.from('studio_cash_anchor').select('as_of,balance_pence').order('as_of', { ascending: false }).limit(1),
    db.from('studio_client_promises').select('id,project_id,title,due_on,state,evidence').limit(300),
    db.from('studio_finance_exception').select('rule,source_refs,state,material_hash,reviewer,expires_at,resolution_note')
      .order('updated_at', { ascending: false }).limit(500)
  ]);
  const invoices = (incomes.data ?? []).map((row: any) => ({
    id: row.id, reference: row.reference, projectId: row.project_id, customer: row.customer,
    amountPence: row.amount_pence, issuedOn: row.issued_on, dueOn: row.due_on,
    status: row.status, voided: Boolean(row.voided_at)
  }));
  const payments = (incomes.data ?? []).flatMap((row: any) => (row.movements ?? []).map((movement: any) => ({
    id: movement.id, invoiceId: row.id, kind: movement.kind, amountPence: movement.amount_pence,
    effectiveOn: movement.effective_on, reference: row.reference, voided: false
  })));
  const supplierOrders = (sourcing.data ?? []).map((row: any) => ({
    id: row.id, projectId: row.project_id, itemId: row.id, reference: row.order_ref,
    amountPence: (row.price_pence ?? 0) * (row.quantity ?? 1), revision: row.terms_revision,
    substituted: false, voided: Boolean(row.voided_at), orderOn: row.committed_on
  }));
  const expenseRows = (expenses.data ?? []).map((row: any) => ({
    id: row.id, projectId: row.project_id, supplierOrderId: row.sourcing_item_id,
    reference: row.reference, amountPence: row.amount_pence, vatPence: row.vat_pence,
    receiptRef: row.receipt_url ? 'receipt' : null, receiptUrl: row.receipt_url,
    documentDate: row.document_date, status: row.status, voided: Boolean(row.voided_at)
  }));
  const openingRow = (anchors.data ?? [])[0] ?? null;
  const promiseRows = (promises.data ?? []).map((row: any) => ({
    id: row.id, projectId: row.project_id, title: row.title, dueOn: row.due_on,
    state: row.state, evidenceRef: row.evidence ? 'evidence' : null
  }));
  const prior = (priorExceptions.data ?? []).map((row: any) => {
    const refs = Array.isArray(row.source_refs) ? row.source_refs.map(String).sort() : [];
    return {
      rule: row.rule, canonicalKey: `${row.rule}:${refs.join('|')}`, state: row.state,
      materialHash: row.material_hash, reviewer: row.reviewer, expiresAt: row.expires_at,
      resolutionNote: row.resolution_note
    };
  });
  return {
    context: {
      invoices, payments, supplierOrders, expenses: expenseRows,
      openingBalance: openingRow ? { asOf: openingRow.as_of, amountPence: openingRow.balance_pence } : null,
      promises: promiseRows, priorExceptions: prior,
      sourceHealth: { ledger: !incomes.error, expenses: !expenses.error, sourcing: !sourcing.error },
      owner: true, now: `${cutoff}T12:00:00.000Z`
    },
    runs: [] as any[]
  };
}
