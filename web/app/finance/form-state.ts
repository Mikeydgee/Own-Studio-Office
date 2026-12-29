export interface ExpenseFormValues {
  project: string;
  sourcing_item: string;
  decision: string;
  supplier: string;
  reference: string;
  category: string;
  document_date: string;
  status: string;
  amount: string;
  vat: string;
  receipt_url: string;
  notes: string;
}

export interface ExpenseFormState {
  error?: string;
  values?: ExpenseFormValues;
}

export function emptyExpenseFormValues(): ExpenseFormValues {
  return {
    project: '', sourcing_item: '', decision: '', supplier: '', reference: '',
    category: 'materials', document_date: '', status: 'committed', amount: '', vat: '0',
    receipt_url: '', notes: ''
  };
}

export function expenseFormValues(form: FormData): ExpenseFormValues {
  const read = (key: string) => String(form.get(key) ?? '').trim();
  return {
    project: read('project'),
    sourcing_item: read('sourcing_item'),
    decision: read('decision'),
    supplier: read('supplier'),
    reference: read('reference'),
    category: read('category'),
    document_date: read('document_date'),
    status: read('status'),
    amount: read('amount'),
    vat: read('vat'),
    receipt_url: read('receipt_url'),
    notes: read('notes')
  };
}
