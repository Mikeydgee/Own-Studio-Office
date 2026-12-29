'use client';

import Link from 'next/link';
import { ArrowRight, ExternalLink, Image as ImageIcon } from 'lucide-react';
import {
  canDecideSourcing, canOrderSourcing, formatSourcingDate, formatSourcingLine, formatSourcingQuantity,
  sourcingDecisionFlag, sourcingDecisionLabel, sourcingDeliveryLabel, sourcingDeliveryUnconfirmed,
  sourcingHref, sourcingLateReason, sourcingMissingDetails, sourcingNextStep, sourcingStatusLabel,
  sourcingStatusTone, type SourcingDecisionOption, type SourcingFilter, type SourcingItem, type SourcingPanel
} from '../../lib/sourcing';
import { SourcingDialog } from './dialog-shell';
import { AdvanceForm, EditForm, OrderForm, ReviewActions, VoidForm } from './item-forms';
import { sourcingNoticeRole, sourcingNotices } from './notices';
import styles from './sourcing.module.css';

export type ItemPanel = Exclude<SourcingPanel, 'add' | 'share'>;

type DecisionLike = Pick<SourcingDecisionOption, 'id' | 'title' | 'status'>;

const dateTimeFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London'
});

function shortDateTime(value: string | null) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? dateTimeFormat.format(date) : null;
}

function Notice({ notice }: { notice?: string }) {
  if (!notice || !Object.hasOwn(sourcingNotices, notice)) return null;
  return <p className="notice" role={sourcingNoticeRole(notice)}>{sourcingNotices[notice]}</p>;
}

function ItemFlags({ item, decision, today, hideDecision }: {
  item: SourcingItem; decision: DecisionLike | null | undefined; today: string; hideDecision?: boolean;
}) {
  const late = sourcingLateReason(item, today);
  const unconfirmed = sourcingDeliveryUnconfirmed(item);
  const flag = sourcingDecisionFlag(item, decision);
  const missing = sourcingMissingDetails(item);
  const showDecision = flag && !hideDecision;
  if (!late && !unconfirmed && !showDecision && missing.length === 0) return null;
  return <div className={styles.chips}>
    {late && <span className={styles.chip} data-tone="failed"><strong>Late:</strong> {late}</span>}
    {unconfirmed && <span className={styles.chip} data-tone="review">
      <strong>Delivery not confirmed:</strong> The supplier has not confirmed a delivery date yet.
    </span>}
    {showDecision && flag && <span className={styles.chip} data-tone={flag.state === 'open' || flag.state === 'unavailable' ? 'review' : 'failed'}>
      {flag.label}
    </span>}
    {missing.map((detail) => <span className={styles.chip} data-tone="muted" key={detail.key}>{detail.label}</span>)}
  </div>;
}

function ItemSummary({ item, decision, today }: { item: SourcingItem; decision: DecisionLike | null | undefined; today: string }) {
  return <div className={styles.itemSummary}>
    {item.image_url
      ? <img className={styles.summaryImage} src={item.image_url} alt="" loading="lazy" referrerPolicy="no-referrer" />
      : <span className={styles.summaryImageFallback}><ImageIcon size={20} aria-hidden /></span>}
    <div className={styles.itemSummaryBody}>
      <p className={styles.itemTop}>
        <span className="status" data-status={sourcingStatusTone(item.status)}>{sourcingStatusLabel[item.status]}</span>
        <span className={styles.roomTag}>{item.room}</span>
      </p>
      <p className={styles.meta}>{[
        item.supplier ?? 'Supplier to confirm',
        formatSourcingQuantity(item),
        item.finish ? `Finish ${item.finish}` : 'Finish to confirm'
      ].join(' · ')}</p>
      <p className={styles.meta}>Line total {formatSourcingLine(item)} · Needed {formatSourcingDate(item.needed_on)} · Expected {formatSourcingDate(item.expected_on)}</p>
      <ItemFlags item={item} decision={decision} today={today} />
    </div>
  </div>;
}

function BackLink({ href }: { href: string }) {
  return <div className={styles.dialogActions}>
    <Link className="button secondary" href={href} scroll={false} prefetch={false} aria-haspopup="dialog">Back to item details</Link>
  </div>;
}

export function ItemDialog({ item, panel, decisions, decisionsUnavailable, owner, notice, today, filter, focus, onClose }: {
  item: SourcingItem;
  panel: ItemPanel;
  decisions: SourcingDecisionOption[];
  decisionsUnavailable: boolean;
  owner: boolean;
  notice?: string;
  today: string;
  filter: SourcingFilter;
  focus?: string;
  onClose: () => void;
}) {
  const decision = item.decision_id ? (decisions.find((row) => row.id === item.decision_id) ?? null) : undefined;
  const flag = sourcingDecisionFlag(item, decision);
  const next = sourcingNextStep(item, decision);
  const viewPanel: ItemPanel = item.voided_at ? 'details' : panel;
  const link = (panelName: SourcingPanel) => sourcingHref({ project: focus, filter, item: item.id, panel: panelName });
  const decisionHref = `/projects/${item.project_id}${item.decision_id ? `#decision-${item.decision_id}` : '#decisions'}`;

  const titles: Record<ItemPanel, { eyebrow: string; title: string }> = {
    details: { eyebrow: `Procurement · ${item.room}`, title: item.title },
    review: { eyebrow: 'Review item', title: item.title },
    edit: { eyebrow: 'Edit schedule item', title: item.title },
    order: { eyebrow: 'Record order', title: item.title },
    advance: { eyebrow: 'Advance stage', title: item.title },
    void: { eyebrow: 'Owner only · Void item', title: item.title }
  };
  const heading = titles[viewPanel];

  const agendaButton = (label: string, panelName: SourcingPanel) =>
    <Link className="button" href={link(panelName)} scroll={false} prefetch={false} aria-haspopup="dialog">
      {label} <ArrowRight size={13} aria-hidden />
    </Link>;

  return <SourcingDialog id={`sourcing-item-${item.id}`} titleId="sourcing-item-dialog-title"
    eyebrow={heading.eyebrow} title={heading.title} onClose={onClose} wide={viewPanel === 'details' || viewPanel === 'edit'}>
    <Notice notice={notice} />

    {viewPanel === 'details' && <>
      <div className={styles.nextBox} data-tone={next.tone}>
        <div>
          <p className={styles.nextLabel}>Next step</p>
          <p>{next.text}</p>
        </div>
        {next.href && <a className="button" href={next.href}>{next.label} <ArrowRight size={13} aria-hidden /></a>}
        {!next.href && next.panel && next.panel !== 'details' && agendaButton(next.label, next.panel)}
      </div>
      <ItemSummary item={item} decision={decision} today={today} />
      <dl className={styles.facts}>
        <div><dt>Supplier</dt><dd>{item.supplier ?? 'To confirm'}</dd></div>
        <div><dt>Finish or sample</dt><dd>{item.finish ?? 'To confirm'}</dd></div>
        <div><dt>Price</dt><dd>{formatSourcingQuantity(item)} · line {formatSourcingLine(item)}</dd></div>
        <div><dt>Lead time</dt><dd>{item.lead_time ?? 'To confirm'}</dd></div>
        <div><dt>Needed on site</dt><dd>{formatSourcingDate(item.needed_on)}</dd></div>
        <div><dt>Expected arrival</dt><dd>{formatSourcingDate(item.expected_on)}</dd></div>
        <div><dt>Committed</dt><dd>{formatSourcingDate(item.committed_on)}</dd></div>
        <div><dt>Delivery</dt><dd>{sourcingDeliveryLabel(item)}{item.delivery_confirmed_on ? ` · ${formatSourcingDate(item.delivery_confirmed_on)}` : ''}</dd></div>
        <div><dt>Order reference</dt><dd>{item.order_ref ?? 'Not ordered yet'}</dd></div>
        <div><dt>Room</dt><dd>{item.room}</dd></div>
        <div><dt>Linked decision</dt><dd>
          {decision
            ? <Link className="text-link" href={decisionHref}>{decision.title} · {decision.status}</Link>
            : item.decision_id
              ? <Link className="text-link" href={decisionHref}>Decision could not be loaded</Link>
              : 'No linked decision'}
        </dd></div>
        {item.decided_by_name && item.status !== 'proposed' && <div>
          <dt>Decided</dt>
          <dd>{sourcingDecisionLabel(item.status)} by {item.decided_by_name}{shortDateTime(item.decided_at) ? ` · ${shortDateTime(item.decided_at)}` : ''}</dd>
        </div>}
        {item.client_note && <div><dt>Client note</dt><dd>{item.client_note}</dd></div>}
        {item.voided_at && <div><dt>Voided</dt><dd>{item.void_reason ?? 'Voided'}{item.voided_at ? ` · ${shortDateTime(item.voided_at) ?? ''}` : ''}</dd></div>}
      </dl>
      <div className={styles.linkRow}>
        <a className="text-link" href={item.url} target="_blank" rel="noreferrer">Open product page <ExternalLink size={12} aria-hidden /></a>
        <Link className="text-link" href={`/projects/${item.project_id}`} prefetch={false}>Open project</Link>
      </div>
      {item.voided_at
        ? <p className={styles.smallNote}>This item is voided. It is hidden from the active schedule and the client share link.</p>
        : <div className={styles.dialogActions}>
          {next.panel !== 'edit' && <Link className="button secondary" href={link('edit')} scroll={false} prefetch={false} aria-haspopup="dialog">Edit details</Link>}
          {canDecideSourcing(item.status) && next.panel !== 'review' && <Link className="button secondary" href={link('review')} scroll={false} prefetch={false} aria-haspopup="dialog">Review and approve</Link>}
          {canOrderSourcing(item.status) && !flag?.blockOrder && next.panel !== 'order' && <Link className="button secondary" href={link('order')} scroll={false} prefetch={false} aria-haspopup="dialog">Record order</Link>}
          {owner && <Link className={`button secondary ${styles.dangerButton}`} href={link('void')} scroll={false} prefetch={false} aria-haspopup="dialog">Void item</Link>}
          <button type="button" className="button secondary" onClick={onClose}>Close</button>
        </div>}
    </>}

    {viewPanel === 'review' && <>
      <ItemSummary item={item} decision={decision} today={today} />
      <div className={styles.nextBox} data-tone="now">
        <div><p className={styles.nextLabel}>What this step does</p><p>{next.text}</p></div>
      </div>
      <ReviewActions item={item} filter={filter} focus={focus} />
      <BackLink href={link('details')} />
    </>}

    {viewPanel === 'edit' && <>
      <ItemSummary item={item} decision={decision} today={today} />
      <EditForm item={item} decisions={decisions} decisionsUnavailable={decisionsUnavailable}
        today={today} filter={filter} focus={focus} />
      <BackLink href={link('details')} />
    </>}

    {viewPanel === 'order' && <>
      <ItemSummary item={item} decision={decision} today={today} />
      {item.status !== 'approved'
        ? <p className={styles.warn}>This item is not ready to order. It must be approved first.</p>
        : flag?.blockOrder
          ? <div className={styles.warn}>
            <p>{flag.label}</p>
            {flag.state !== 'unavailable' && <a className="text-link" href={decisionHref}>Open the linked decision <ArrowRight size={13} aria-hidden /></a>}
          </div>
          : <OrderForm item={item} today={today} filter={filter} focus={focus} />}
      <BackLink href={link('details')} />
    </>}

    {viewPanel === 'advance' && <>
      <ItemSummary item={item} decision={decision} today={today} />
      {item.status === 'ordered' || item.status === 'delivered'
        ? <AdvanceForm item={item} filter={filter} focus={focus} next={item.status === 'ordered' ? 'delivered' : 'installed'} />
        : <p className={styles.warn}>There is no stage to advance from here. Open the item to see its next step.</p>}
      <BackLink href={link('details')} />
    </>}

    {viewPanel === 'void' && <>
      <ItemSummary item={item} decision={decision} today={today} />
      {owner
        ? <VoidForm item={item} filter={filter} focus={focus} />
        : <p className={styles.ownerNote}>Only the studio owner can void a schedule item. Ask the owner if this row should be removed.</p>}
      <BackLink href={link('details')} />
    </>}
  </SourcingDialog>;
}
