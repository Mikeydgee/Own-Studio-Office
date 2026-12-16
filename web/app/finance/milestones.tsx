import { requireMember } from '../../lib/access';
import { formatIncomePounds, incomeDate } from '../../lib/income';
import { recordMilestoneInvoice, recordMilestoneSchedule } from './income-actions';
import styles from './finance.module.css';

interface Plan {
  quote_id: string;
  quote_version: number;
  accepted_on: string;
  items: { sequence: number; label: string; amount_pence: number; due_on: string }[];
}
interface Quote {
  id: string;
  version: number;
  total_pence: number;
  valid_until: string;
}
interface Recorded {
  id: string;
  accepted_quote_id: string | null;
  accepted_milestone_sequence?: number | null;
  reference?: string | null;
  voided_at?: string | null;
}

export async function Milestones({ project, quotes, invoices, today }: {
  project: string; quotes: Quote[]; invoices: Recorded[]; today: string;
}) {
  const { db, owner } = await requireMember();
  if (!owner) return null;
  const { data, error } = await db.from('studio_milestone_invoice_plans')
    .select('quote_id,quote_version,accepted_on,items:studio_milestone_invoice_items(sequence,label,amount_pence,due_on)')
    .eq('project_id', project).order('recorded_at', { ascending: false });
  if (error || !data) return <p className="notice" role="alert">Milestone invoice schedules could not be checked.</p>;
  const plans = data as Plan[];
  const unavailable = new Set([...plans.map((plan) => plan.quote_id),
    ...invoices.flatMap((row) => row.accepted_quote_id ? [row.accepted_quote_id] : [])]);
  const eligible = quotes.filter((quote) => !unavailable.has(quote.id));
  if (!plans.length && !eligible.length) return null;

  return <section className="panel" aria-labelledby="milestone-schedule">
    <div className="panel-heading">
      <div><p className="eyebrow">Agreed invoice schedule</p><h2 id="milestone-schedule">Milestone invoice evidence</h2></div>
    </div>
    <p>Record already agreed billing dates, then record each invoice when issued. Planning does not create or send invoices. A recorded milestone invoice is visible to authorised project contacts.</p>
    {eligible.length > 0 && <details className={styles.add}>
      <summary>Record a schedule instead of one whole-quote invoice</summary>
      <form className={styles.actionForm} action={recordMilestoneSchedule}>
        <input type="hidden" name="project" value={project} />
        <label>Accepted quote<select name="quote" defaultValue="" required>
          <option value="" disabled>Choose exact accepted version</option>
          {eligible.map((quote) => <option key={quote.id} value={quote.id}>v{quote.version} · {formatIncomePounds(quote.total_pence)} · valid to {incomeDate(quote.valid_until)}</option>)}
        </select></label>
        <label>Accepted on<input type="date" name="accepted_on" max={today} required /></label>
        <label>Evidence of the agreed dates and amounts<input name="evidence" maxLength={160} required placeholder="Signed payment schedule reference" /></label>
        <p>Use at least two milestones in due-date order. They must add up to the accepted quote total. This record cannot be edited in place.</p>
        {[1, 2, 3, 4, 5, 6].map((index) => <fieldset key={index}>
          <legend>Milestone {index}{index > 2 ? ' (optional)' : ''}</legend>
          <label>Label<input name={`label-${index}`} maxLength={100} required={index < 3} /></label>
          <label>Amount (£)<input name={`amount-${index}`} inputMode="decimal" maxLength={20} required={index < 3} /></label>
          <label>Agreed payment due<input type="date" name={`due-${index}`} required={index < 3} /></label>
        </fieldset>)}
        <button className="button secondary">Save agreed schedule</button>
      </form>
    </details>}
    {plans.map((plan) => <section key={plan.quote_id}>
      <h3>Quote v{plan.quote_version} · accepted {incomeDate(plan.accepted_on)}</h3>
      <ul>{[...plan.items].sort((left, right) => left.sequence - right.sequence).map((item) => {
        const invoice = invoices.find((row) => row.accepted_quote_id === plan.quote_id && row.accepted_milestone_sequence === item.sequence);
        return <li key={item.sequence} className={styles.row}>
          <div className={styles.rowMain}>
            <p><strong>{item.label}</strong> · {formatIncomePounds(item.amount_pence)} · due {incomeDate(item.due_on)}</p>
            {invoice ? <p><a href={`#income-${invoice.id}`}>{invoice.reference ?? 'Recorded invoice'}</a>{invoice.voided_at ? ' (voided, review before reissuing)' : ''}</p>
              : <details><summary>Record issued invoice</summary>
                <form className={styles.actionForm} action={recordMilestoneInvoice}>
                  <input type="hidden" name="project" value={project} />
                  <input type="hidden" name="quote" value={plan.quote_id} />
                  <input type="hidden" name="sequence" value={item.sequence} />
                  <label>Invoice reference<input name="reference" maxLength={40} required /></label>
                  <label>Actual issue date<input name="issued_on" type="date"
                    min={plan.accepted_on} max={item.due_on < today ? item.due_on : today} required /></label>
                  <button className="button secondary">Record only</button>
                </form>
              </details>}
          </div>
        </li>;
      })}</ul>
    </section>)}
  </section>;
}
