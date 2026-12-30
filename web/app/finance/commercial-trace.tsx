import Link from 'next/link';
import { requireMember } from '../../lib/access';
import { formatIncomePounds, incomeDate } from '../../lib/income';
import { linkVariationSupplierOrder, recordSourcingSubstitution } from './income-actions';
import styles from './finance.module.css';

interface VariationOption {
  review_id: string;
  revision: number;
  title: string;
  amount_pence: number;
  vat_basis: string;
  quote_version: number;
}
interface VariationLink {
  item_id: string;
  review_id: string;
  accepted_revision: number;
  quote_version: number;
  supplier_revision: number;
  order_ref: string;
  order_on: string;
  evidence_ref: string;
}

interface InvoiceTrace {
  id: string;
  reference: string;
  amount_pence: number;
  status: 'invoiced' | 'paid';
  document_date: string;
}
interface SupplierTrace {
  item_id: string;
  title: string;
  supplier: string | null;
  decision_revision: number | null;
  approved_at: string | null;
  order_ref: string | null;
  order_on: string | null;
  delivery_on: string | null;
  ordered_pence: number | null;
  invoiced_pence: number;
  paid_pence: number;
  remaining_pence: number;
  invoices: InvoiceTrace[];
  replaces: string | null;
  replaced_by: string | null;
  voided: boolean;
}

export async function CommercialTrace({ project, cashMargin }: { project: string; cashMargin: number | null }) {
  const { db, owner } = await requireMember();
  if (!owner) return null;
  const [{ data, error }, variationOptions, variationLinks] = await Promise.all([
    db.rpc('studio_commercial_supplier_trace', { p_project: project }),
    db.rpc('studio_commercial_variation_options', { p_project: project }),
    db.from('studio_commercial_variation_orders')
      .select('item_id,review_id,accepted_revision,quote_version,supplier_revision,order_ref,order_on,evidence_ref')
      .eq('project_id', project)
  ]);
  if (error || !data) return <p className="notice" role="alert">Supplier evidence could not be loaded.</p>;
  const rows = data as SupplierTrace[];
  if (!rows.length) return null;
  const count = rows.filter((r) => !r.voided && r.order_on && r.ordered_pence === null).length;
  const committed = rows.reduce((sum, row) => sum + row.remaining_pence, 0);
  const unpaid = rows.reduce((sum, row) => sum + row.invoiced_pence - row.paid_pence, 0);
  const labels = new Map(rows.map((r) => [r.item_id, r.title]));
  const variationReady = !(variationOptions.error || variationLinks.error);
  const variationChoices = (variationOptions.data ?? []) as VariationOption[];
  const links = new Map((variationLinks.data ?? []).map((item: VariationLink) => [item.item_id, item]));
  const orderChoices = rows.filter((row) => !row.voided && row.decision_revision && row.order_on && row.order_ref && !links.has(row.item_id));
  const originals = rows.filter((r) => r.voided && !r.delivery_on && !r.replaced_by);
  const replacements = rows.filter((r) => !r.voided && r.decision_revision && !r.replaces);
  return <section className="panel" aria-labelledby="commercial-trace">
    <div className="panel-heading">
      <div><p className="eyebrow">Procurement evidence</p><h2 id="commercial-trace">Decision to supplier invoice</h2></div>
    </div>
    <p>Uninvoiced order commitments: <strong>{formatIncomePounds(committed)}</strong> · Unpaid linked invoices: <strong>{formatIncomePounds(unpaid)}</strong></p>
    {count > 0
      ? <p role="status">{count} orders lack dated approval pricing. Commitment totals may be incomplete.</p>
      : cashMargin !== null && <p>Cash margin after these unpaid sourcing costs: <strong>{formatIncomePounds(cashMargin - committed - unpaid)}</strong>.
        This is not a profit forecast: it excludes future income and unlinked or non-sourcing commitments.</p>}
    {!variationReady && <p role="status">Variation order evidence could not be checked.</p>}
    <ul className={styles.rows ?? ''}>{rows.map((row) => {
      const linked = links.get(row.item_id);
      const variation = linked && variationChoices.find((option) =>
        option.review_id === linked.review_id && option.revision === linked.accepted_revision);
      return <li key={row.item_id} className={styles.row} id={`supplier-${row.item_id}`}>
      <div className={styles.rowMain}>
        <h3>{row.title}{row.supplier && <> · {row.supplier}</>}</h3>
        <p>{row.decision_revision
          ? <>Approval v{row.decision_revision} · {incomeDate(row.approved_at?.slice(0, 10) ?? null)}</>
          : 'No verified approval revision'}</p>
        <p>{row.order_on ? <>Order {row.order_ref ?? 'reference missing'} · {incomeDate(row.order_on)}</> : 'No order recorded'}
          {' · '}{row.delivery_on ? <>Delivery recorded {incomeDate(row.delivery_on)}</> : 'No delivery recorded'}
          {row.voided && ' · Voided'}</p>
        {linked && <div>
          <p>Client variation {variation?.title ?? 'historical receipt'} · accepted revision {linked.accepted_revision}
            {' · '}linked quote v{linked.quote_version} · supplier approval v{linked.supplier_revision}</p>
          <p>Existing order {linked.order_ref} · {incomeDate(linked.order_on)} · evidence {linked.evidence_ref}</p>
          {(row.order_ref !== linked.order_ref || row.order_on !== linked.order_on)
            && <p role="status">Current order fields differ from this saved receipt. Check the original evidence.</p>}
        </div>}
        {row.replaces && <p>Replaces <a href={`#supplier-${row.replaces}`}>{labels.get(row.replaces) ?? 'original item'}</a>.</p>}
        {row.replaced_by && <p>Replaced by <a href={`#supplier-${row.replaced_by}`}>{labels.get(row.replaced_by) ?? 'replacement'}</a>.</p>}
        {row.ordered_pence !== null && row.invoiced_pence > row.ordered_pence
          && <p role="status">Supplier invoices exceed the recorded order commitment.</p>}
        <p>{formatIncomePounds(row.invoiced_pence)} invoiced · {formatIncomePounds(row.paid_pence)} paid</p>
        {row.invoices.length > 0 && <ul>{row.invoices.map((invoice) => <li key={invoice.id}>
          <Link href={`/finance?project=${project}&from=${invoice.document_date}&to=${invoice.document_date}#expense-${invoice.id}`}>
            {invoice.reference} · {formatIncomePounds(invoice.amount_pence)} · {invoice.status}
          </Link>
        </li>)}</ul>}
      </div>
    </li>; })}</ul>
    {variationReady && variationChoices.length > 0 && orderChoices.length > 0 && <details className={styles.add}>
      <summary>Link an accepted client variation to an existing supplier order</summary>
      <form className={styles.actionForm} action={linkVariationSupplierOrder}>
        <input type="hidden" name="project" value={project} />
        <p>Record the relationship only. This does not place, change or authorise an order.</p>
        <label>Current accepted variation<select name="accepted_review" defaultValue="" required>
          <option value="" disabled>Choose accepted revision</option>
          {variationChoices.map((item) => <option key={item.review_id} value={`${item.review_id}:${item.revision}`}>
            {item.title} · revision {item.revision} · quote v{item.quote_version} · {formatIncomePounds(item.amount_pence)} ({item.vat_basis === 'included' ? 'VAT included' : item.vat_basis === 'excluded' ? 'VAT excluded' : 'no VAT'})
          </option>)}
        </select></label>
        <label>Already recorded order<select name="item" defaultValue="" required>
          <option value="" disabled>Choose supplier order</option>
          {orderChoices.map((item) => <option key={item.item_id} value={item.item_id}>{item.title} · {item.order_ref}</option>)}
        </select></label>
        <label>Order proof reference<input name="evidence" maxLength={160} required /></label>
        <button className="button secondary">Save evidence link</button>
      </form>
    </details>}
    {originals.length > 0 && replacements.length > 0 && <details className={styles.add}>
      <summary>Record an approved substitution</summary>
      <form className={styles.actionForm} action={recordSourcingSubstitution}>
        <input type="hidden" name="project" value={project} />
        <label>Original (voided, not delivered)<select name="original" defaultValue="" required>
          <option value="" disabled>Choose original</option>
          {originals.map((item) => <option value={item.item_id} key={item.item_id}>{item.title}</option>)}
        </select></label>
        <label>Replacement (approved)<select name="replacement" defaultValue="" required>
          <option value="" disabled>Choose replacement</option>
          {replacements.map((item) => <option value={item.item_id} key={item.item_id}>{item.title}</option>)}
        </select></label>
        <label>Reason and evidence reference<input name="reason" required maxLength={500} /></label>
        <button className="button secondary">Link substitution</button>
      </form>
    </details>}
  </section>;
}
