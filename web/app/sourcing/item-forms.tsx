'use client';

import { useActionState } from 'react';
import { ConfirmSubmit } from '../confirm-submit';
import { hasCurrentSourcingApproval, type SourcingDecisionOption, type SourcingItem } from '../../lib/sourcing';
import {
  advanceSourcingItem, orderSourcingItem, updateSourcingItem, voidSourcingItem,
  type SourcingFormState
} from './actions';
import styles from './sourcing.module.css';

export function ItemForms({ item, decisions, today, owner, canSample, canDeliver, canInstall, preserveCurrentDecision }: {
  item: SourcingItem;
  decisions: SourcingDecisionOption[];
  today: string;
  owner: boolean;
  canSample: boolean;
  canDeliver: boolean;
  canInstall: boolean;
  preserveCurrentDecision?: boolean;
}) {
  const [orderState, orderAction, orderPending] = useActionState(orderSourcingItem, {} as SourcingFormState);
  const [updateState, updateAction, updatePending] = useActionState(updateSourcingItem, {} as SourcingFormState);
  const [voidState, voidAction, voidPending] = useActionState(voidSourcingItem, {} as SourcingFormState);
  const order = orderState.values ?? {};
  const details = updateState.values ?? {};
  const voided = voidState.values ?? {};
  const committed = ['ordered', 'delivered', 'installed'].includes(item.status);
  const projectDecisions = decisions.filter((decision) => decision.project_id === item.project_id);
  const currentDecision = details.decision_id ?? item.decision_id ?? '';
  // Keep a current choice selected when it is no longer offered by the
  // bounded picker. Expanding details must not silently submit an unlink.
  const keepCurrent = preserveCurrentDecision && currentDecision && !projectDecisions.some(({ id }) => id === currentDecision);

  return <>
    {hasCurrentSourcingApproval(item) && <form key={orderState.values ? JSON.stringify(orderState.values) : 'initial'}
      className={styles.orderForm} action={orderAction}>
      <input type="hidden" name="item" value={item.id} />
      <input type="hidden" name="project" value={item.project_id} />
      <input type="hidden" name="revision" value={item.terms_revision} />
      <label>Order reference<input name="order_ref" required maxLength={120}
        defaultValue={order.order_ref ?? item.order_ref ?? ''} placeholder="PO or supplier reference" /></label>
      <label>Committed on<input name="committed_on" type="date" required max={today}
        defaultValue={order.committed_on ?? item.committed_on ?? today} /></label>
      <label>Expected arrival<input name="expected_on" type="date"
        defaultValue={order.expected_on ?? item.expected_on ?? ''} /></label>
      <button className="button secondary" disabled={orderPending}>{orderPending ? 'Saving…' : 'Mark ordered'}</button>
      {orderState.error && <p className="notice" role="alert">{orderState.error}</p>}
    </form>}

    {canSample && <form className={styles.inlineForm} action={advanceSourcingItem}>
      <input type="hidden" name="item" value={item.id} />
      <input type="hidden" name="project" value={item.project_id} />
      <input type="hidden" name="next" value="sample_ordered" />
      <input type="hidden" name="revision" value={item.terms_revision} />
      <button className="text-link">Mark sample ordered</button>
    </form>}
    {canDeliver && <form className={styles.inlineForm} action={advanceSourcingItem}>
      <input type="hidden" name="item" value={item.id} />
      <input type="hidden" name="project" value={item.project_id} />
      <input type="hidden" name="next" value="delivered" />
      <input type="hidden" name="revision" value={item.terms_revision} />
      <button className="text-link">Mark delivered</button>
    </form>}
    {canInstall && <form className={styles.inlineForm} action={advanceSourcingItem}>
      <input type="hidden" name="item" value={item.id} />
      <input type="hidden" name="project" value={item.project_id} />
      <input type="hidden" name="next" value="installed" />
      <input type="hidden" name="revision" value={item.terms_revision} />
      <button className="text-link">Mark installed</button>
    </form>}

    <details className={styles.edit}>
      <summary>Edit schedule details</summary>
      <form key={updateState.values ? JSON.stringify(updateState.values) : 'initial'} className="stack" action={updateAction}>
        <input type="hidden" name="item" value={item.id} />
        <input type="hidden" name="project" value={item.project_id} />
        <input type="hidden" name="revision" value={item.terms_revision} />
        <div className="form-grid">
          <label>Quantity<input name="quantity" type="number" min={1} max={9999} readOnly={committed}
            defaultValue={details.quantity ?? String(item.quantity)} /></label>
          <label>Finish or sample<input name="finish" maxLength={200} readOnly={committed}
            defaultValue={details.finish ?? item.finish ?? ''} /></label>
          <label>Needed on site<input name="needed_on" type="date"
            defaultValue={details.needed_on ?? item.needed_on ?? ''} /></label>
          <label>Expected arrival<input name="expected_on" type="date"
            defaultValue={details.expected_on ?? item.expected_on ?? ''} /></label>
          <label>Delivery confirmed<input name="delivery_confirmed_on" type="date" max={today}
            defaultValue={details.delivery_confirmed_on ?? item.delivery_confirmed_on ?? ''} /></label>
          <label>Linked decision<select name="decision_id" defaultValue={currentDecision}>
            <option value="">No linked decision</option>
            {keepCurrent && <option value={currentDecision}>Current linked decision (not in available choices)</option>}
            {projectDecisions.map((decision) => <option value={decision.id} key={decision.id}>
              {decision.title} · {decision.status}
            </option>)}
          </select></label>
        </div>
        {keepCurrent && <p className="muted">The current link is retained here. If it is no longer eligible, choose another decision or explicitly remove the link before saving.</p>}
        {committed
          ? <p className="muted">Order details are locked. Ask the owner to void and replace the item if the quantity or finish changed.</p>
          : <p className="muted">Changing the quantity or finish requires a new approval before this item can be ordered.</p>}
        <p className="muted">Leave the delivery date blank until the supplier confirms it. The buying view flags an expected arrival after the needed-on-site date.</p>
        {updateState.error && <p className="notice" role="alert">{updateState.error}</p>}
        <button className="button secondary" disabled={updatePending}>{updatePending ? 'Saving…' : 'Save details'}</button>
      </form>
    </details>

    {owner && <details className={styles.void}>
      <summary>Void this item</summary>
      <form key={voidState.values ? JSON.stringify(voidState.values) : 'initial'} className="stack" action={voidAction}>
        <input type="hidden" name="item" value={item.id} />
        <input type="hidden" name="project" value={item.project_id} />
        <label>Reason<input name="reason" required maxLength={500}
          defaultValue={voided.reason ?? ''} placeholder="Why this row should be removed from the active schedule" /></label>
        <p className="muted">Voiding keeps the record and its reason. It removes the item from the board, buying view and client share link.</p>
        {voidState.error && <p className="notice" role="alert">{voidState.error}</p>}
        <ConfirmSubmit label={voidPending ? 'Saving…' : 'Void item'} disabled={voidPending}
          question={`Void this sourcing item: “${item.title}”? The record and reason are kept, but it leaves the board and share link.`}
          confirmLabel="Yes, void item" keepLabel="Keep item" />
      </form>
    </details>}
  </>;
}
