'use client';

import { useActionState } from 'react';
import { canLinkSourcingDecision, type SourcingDecisionOption, type SourcingItem } from '../../lib/sourcing';
import {
  advanceSourcingItem, orderSourcingItem, setSourcingDecision, updateSourcingItem, voidSourcingItem,
  type SourcingFormState
} from './actions';
import styles from './sourcing.module.css';

const empty: SourcingFormState = {};

function Hidden({ item, filter, focus }: { item: SourcingItem; filter: string; focus?: string }) {
  return <>
    <input type="hidden" name="item" value={item.id} />
    <input type="hidden" name="project" value={item.project_id} />
    <input type="hidden" name="revision" value={item.terms_revision ?? ''} />
    <input type="hidden" name="filter" value={filter} />
    <input type="hidden" name="focus" value={focus ?? ''} />
  </>;
}

/** Approve, decline or mark a sample as ordered from the review dialog. */
export function ReviewActions({ item, filter, focus }: { item: SourcingItem; filter: string; focus?: string }) {
  return <div className={styles.formStack}>
    <div className={styles.actionRow}>
      <form action={setSourcingDecision}>
        <Hidden item={item} filter={filter} focus={focus} />
        <button className="button" name="decision" value="approved">Approve item</button>
      </form>
      <form action={setSourcingDecision}>
        <Hidden item={item} filter={filter} focus={focus} />
        <button className="button secondary" name="decision" value="declined">Decline</button>
      </form>
    </div>
    {item.status === 'proposed' && <form action={advanceSourcingItem} className={styles.actionRow}>
      <Hidden item={item} filter={filter} focus={focus} />
      <input type="hidden" name="next" value="sample_ordered" />
      <button className="button secondary">Mark sample ordered</button>
    </form>}
    <p className={styles.smallNote}>
      Approving lets the team order the item. Declining closes it and removes it from the buying view.
      {item.status === 'proposed' ? ' Mark sample ordered first if the client needs to see the finish.' : ''}
    </p>
  </div>;
}

export function OrderForm({ item, today, filter, focus }: {
  item: SourcingItem; today: string; filter: string; focus?: string;
}) {
  const [state, action, pending] = useActionState(orderSourcingItem, empty);
  const entered = state.values ?? {};
  const orderRef = entered.order_ref ?? item.order_ref ?? '';
  const committedOn = entered.committed_on ?? item.committed_on ?? today;
  const expectedOn = entered.expected_on ?? item.expected_on ?? '';
  return <form key={state.values ? JSON.stringify(state.values) : 'initial'} action={action} className="stack">
    <Hidden item={item} filter={filter} focus={focus} />
    <label>Order reference<input name="order_ref" required maxLength={120} defaultValue={orderRef}
      placeholder="PO or supplier reference" autoFocus /></label>
    <div className="form-grid">
      <label>Committed on<input name="committed_on" type="date" required max={today} defaultValue={committedOn} /></label>
      <label>Expected arrival<input name="expected_on" type="date" defaultValue={expectedOn} /></label>
    </div>
    <p className={styles.smallNote}>
      The commitment date is the day the studio placed the order. Leave the expected arrival blank
      until the supplier gives a date; the buying view flags ordered items without a confirmed delivery.
    </p>
    {state.error && <p className="notice" role="alert">{state.error}</p>}
    <div className={styles.formActions}>
      <button className="button" disabled={pending}>{pending ? 'Saving…' : 'Mark ordered'}</button>
    </div>
  </form>;
}

export function EditForm({ item, decisions, decisionsUnavailable, today, filter, focus }: {
  item: SourcingItem; decisions: SourcingDecisionOption[]; decisionsUnavailable: boolean;
  today: string; filter: string; focus?: string;
}) {
  const [state, action, pending] = useActionState(updateSourcingItem, empty);
  const entered = state.values ?? {};
  const committed = ['ordered', 'delivered', 'installed'].includes(item.status);
  const initial = {
    room: item.room,
    title: item.title,
    supplier: item.supplier ?? '',
    price: item.price_pence === null ? '' : (item.price_pence / 100).toFixed(2),
    lead_time: item.lead_time ?? '',
    quantity: String(item.quantity),
    finish: item.finish ?? '',
    needed_on: item.needed_on ?? '',
    expected_on: item.expected_on ?? '',
    delivery_confirmed_on: item.delivery_confirmed_on ?? '',
    decision_id: item.decision_id ?? ''
  };
  const value = (key: keyof typeof initial) => entered[key] ?? initial[key];
  const projectDecisions = decisions.filter((decision) =>
    decision.project_id === item.project_id && (canLinkSourcingDecision(decision.status) || decision.id === item.decision_id));
  const currentKnown = projectDecisions.some((decision) => decision.id === item.decision_id);
  const focusField = item.status === 'ordered' && !item.delivery_confirmed_on ? 'delivery'
    : !item.supplier ? 'supplier'
      : item.price_pence === null ? 'price'
        : !item.needed_on ? 'needed' : null;

  return <form key={state.values ? JSON.stringify(state.values) : 'initial'} action={action} className="stack">
    <Hidden item={item} filter={filter} focus={focus} />
    {decisionsUnavailable && <p className="notice" role="status">
      Decision choices could not be loaded. The current linked decision is kept unless you change it.
    </p>}
    <div className="form-grid">
      <label>Room<input name="room" required maxLength={80} defaultValue={value('room')} /></label>
      <label>Product title<input name="title" required maxLength={160} defaultValue={value('title')} /></label>
    </div>
    <div className="form-grid">
      <label>Supplier<input name="supplier" maxLength={160} defaultValue={value('supplier')}
        autoFocus={focusField === 'supplier'} placeholder="Sample Furniture" /></label>
      <label>Price in pounds<input name="price" inputMode="decimal" maxLength={20} defaultValue={value('price')}
        autoFocus={focusField === 'price'} placeholder="1250.00 · blank to confirm" /></label>
      <label>Lead time<input name="lead_time" maxLength={120} defaultValue={value('lead_time')} placeholder="6 weeks" /></label>
      <label>Quantity<input name="quantity" type="number" min={1} max={9999} readOnly={committed}
        defaultValue={value('quantity')} /></label>
      <label>Finish or sample<input name="finish" maxLength={200} defaultValue={value('finish')} readOnly={committed}
        placeholder="Natural oak, sample approved" /></label>
      <label>Needed on site<input name="needed_on" type="date" defaultValue={value('needed_on')}
        autoFocus={focusField === 'needed'} /></label>
      <label>Expected arrival<input name="expected_on" type="date" defaultValue={value('expected_on')} /></label>
      <label>Delivery confirmed<input name="delivery_confirmed_on" type="date" max={today}
        defaultValue={value('delivery_confirmed_on')} autoFocus={focusField === 'delivery'} /></label>
    </div>
    <label>Linked decision<select name="decision_id" defaultValue={value('decision_id')}>
      <option value="">No linked decision</option>
      {projectDecisions.map((decision) => <option value={decision.id} key={decision.id}>
        {decision.title} · {decision.status}
      </option>)}
      {item.decision_id && !currentKnown && <option value={item.decision_id}>Current linked decision (status unavailable)</option>}
    </select></label>
    {committed && <p className={styles.smallNote}>
      Order details are locked. Ask the owner to void and replace the item if the quantity or finish changed.
    </p>}
    <p className={styles.smallNote}>
      A blank price shows as “Price to confirm”. Leave delivery confirmed blank until the supplier confirms it.
      An item can be ordered only when its linked client decision is approved.
    </p>
    {state.error && <p className="notice" role="alert">{state.error}</p>}
    <div className={styles.formActions}>
      <button className="button" disabled={pending}>{pending ? 'Saving…' : 'Save details'}</button>
    </div>
  </form>;
}

export function AdvanceForm({ item, filter, focus, next }: {
  item: SourcingItem; filter: string; focus?: string; next: 'delivered' | 'installed';
}) {
  return <form action={advanceSourcingItem} className="stack">
    <Hidden item={item} filter={filter} focus={focus} />
    <input type="hidden" name="next" value={next} />
    <p>{next === 'delivered'
      ? 'Confirm the item has arrived. It moves from Ordered to Delivered.'
      : 'Confirm the item is installed and the work is complete. It moves from Delivered to Installed.'}</p>
    {next === 'delivered' && !item.delivery_confirmed_on && <p className={styles.warn}>
      No supplier delivery confirmation date is recorded yet. You can record it first in Edit details.
    </p>}
    <div className={styles.formActions}>
      <button className="button">{next === 'delivered' ? 'Mark delivered' : 'Mark installed'}</button>
    </div>
  </form>;
}

export function VoidForm({ item, filter, focus }: { item: SourcingItem; filter: string; focus?: string }) {
  const [state, action, pending] = useActionState(voidSourcingItem, empty);
  const entered = state.values ?? {};
  return <form key={state.values ? JSON.stringify(state.values) : 'initial'} action={action} className="stack">
    <Hidden item={item} filter={filter} focus={focus} />
    <p>Voiding keeps the record and its reason. It removes the item from the room board, the buying view
      and the client share link. Only a studio owner can void an item.</p>
    <label>Reason<input name="reason" required maxLength={500} defaultValue={entered.reason ?? ''}
      placeholder="Why this row should be removed from the active schedule" autoFocus /></label>
    <label className="checkbox"><input type="checkbox" name="confirm" value="yes" required />
      I understand this item is removed from the active schedule and client share link.</label>
    {state.error && <p className="notice" role="alert">{state.error}</p>}
    <div className={styles.formActions}>
      <button className="button secondary" disabled={pending}>{pending ? 'Voiding…' : 'Void item'}</button>
    </div>
  </form>;
}
