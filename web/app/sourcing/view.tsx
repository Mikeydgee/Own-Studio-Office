import { ExternalLink, Image as ImageIcon } from 'lucide-react';
import {
  buyingGroups, canAdvanceSourcing, canDecideSourcing, formatSourcingDate, formatSourcingLine,
  formatSourcingQuantity, formatSourcingTotal, hasCurrentSourcingApproval, procurementSummary, sourcingDecisionLabel,
  sourcingDeliveryLabel, sourcingDeliveryUnconfirmed, sourcingLateReason, sourcingStatusLabel,
  sourcingStatusTone, type SourcingDecisionOption, type SourcingItem, type SourcingProject
} from '../../lib/sourcing';
import { ukDate } from '../../lib/studio';
import { setSourcingDecision } from './actions';
import { AddSourcingForm } from './add-form';
import { ItemForms } from './item-forms';
import { ShareForm } from './share-form';
import styles from './sourcing.module.css';

const notices: Record<string, string> = {
  added: 'Product saved to the schedule.',
  updated: 'The product status is updated.',
  ordered: 'Order reference and commitment date saved.',
  details: 'Schedule details saved.',
  sample: 'Sample marked as ordered.',
  delivered: 'Delivery recorded.',
  installed: 'Installation recorded.',
  voided: 'Item voided and removed from the active schedule.',
  invalid: 'Check the project, room, link, price, dates and product title.',
  price: 'Enter the price in pounds, for example 1250.00.',
  manual: 'The page could not be read. Add the product title by hand and try again.',
  order: 'Add an order reference before you mark this item as ordered.',
  failed: 'The product could not be saved. Try again.'
};

const goodNotice = (notice?: string) => notice === 'added' || notice === 'updated' || notice === 'ordered' ||
  notice === 'details' || notice === 'sample' || notice === 'delivered' || notice === 'installed' || notice === 'voided';

function ItemCard({ item, decisions, today, owner }: {
  item: SourcingItem;
  decisions: SourcingDecisionOption[];
  today: string;
  owner: boolean;
}) {
  const decision = decisions.find((row) => row.id === item.decision_id);
  const lateReason = sourcingLateReason(item, today);
  const unconfirmed = sourcingDeliveryUnconfirmed(item);

  return <li className={styles.item} data-late={lateReason ? true : undefined}>
    {item.image_url
      ? <img className={styles.image} src={item.image_url} alt="" loading="lazy" referrerPolicy="no-referrer" />
      : <span className={styles.imageFallback}><ImageIcon size={20} aria-hidden /></span>}
    <div className={styles.itemBody}>
      <div className={styles.itemTop}>
        <span className="status" data-status={sourcingStatusTone(item.status)}>{sourcingStatusLabel[item.status]}</span>
        <span className={styles.roomTag}>{item.room}</span>
      </div>
      <a className={styles.itemTitle} href={item.url} target="_blank" rel="noreferrer">
        {item.title}<ExternalLink size={12} aria-hidden />
      </a>
      <p className={styles.meta}>{[
        item.supplier,
        formatSourcingQuantity(item),
        item.lead_time ? `Lead time ${item.lead_time}` : null
      ].filter(Boolean).join(' · ')}</p>
      <p className={styles.meta}>Line total {formatSourcingLine(item)}</p>
      <dl className={styles.itemDetails}>
        <div><dt>Needed</dt><dd>{formatSourcingDate(item.needed_on)}</dd></div>
        <div><dt>Expected</dt><dd>{formatSourcingDate(item.expected_on)}</dd></div>
        <div><dt>Delivery</dt><dd>{sourcingDeliveryLabel(item)}</dd></div>
        <div><dt>Committed</dt><dd>{formatSourcingDate(item.committed_on)}</dd></div>
      </dl>
      {item.finish && <p className={styles.note}>Finish: {item.finish}</p>}
      {decision && <p className={styles.note}>Decision: <a href={`/projects/${item.project_id}#decisions`}>{decision.title}</a> · {decision.status === 'open' ? 'waiting' : decision.status}</p>}
      {lateReason && <p className={styles.flag} data-tone="failed">{lateReason}</p>}
      {unconfirmed && <p className={styles.flag} data-tone="review">Supplier has not confirmed delivery.</p>}
      {item.client_note && <p className={styles.note}>Client note: {item.client_note}</p>}
      {item.decided_by_name && item.status !== 'proposed' && <p className={styles.note}>
        {sourcingDecisionLabel(item.status)} by {item.decided_by_name}.
      </p>}
      {Boolean(item.decision_history?.length) && <details className={styles.edit}>
        <summary>Decision record · latest five</summary>
        <ul>{item.decision_history?.map((receipt) => <li key={receipt.revision}>
          <p className={styles.note}>Revision {receipt.revision} · {sourcingDecisionLabel(receipt.outcome)} by {receipt.actor}
            {receipt.source === 'studio' ? ' (studio)' : ' (client link)'} · {ukDate.format(new Date(receipt.decided_at))}</p>
          <p className={styles.note}>{[
            receipt.shown_terms.room, receipt.shown_terms.title, receipt.shown_terms.supplier,
            formatSourcingQuantity(receipt.shown_terms), receipt.shown_terms.finish,
            receipt.shown_terms.lead_time
          ].filter(Boolean).join(' · ')}</p>
        </li>)}</ul>
      </details>}
      {item.order_ref && item.status !== 'approved' && <p className={styles.note}>Order {item.order_ref}</p>}
      {item.status === 'approved' && !hasCurrentSourcingApproval(item) &&
        <p className="muted">The old approval did not capture these terms. Review this revision before ordering.</p>}
      {item.terms_revision != null &&
        (canDecideSourcing(item.status) || (item.status === 'approved' && !hasCurrentSourcingApproval(item))) &&
        <form className={styles.inlineForm} action={setSourcingDecision}>
        <input type="hidden" name="item" value={item.id} />
        <input type="hidden" name="project" value={item.project_id} />
        <input type="hidden" name="revision" value={item.terms_revision} />
        <button className="text-link" name="decision" value="approved">Studio approve</button>
        <button className="text-link" name="decision" value="declined">Studio decline</button>
      </form>}
      <ItemForms item={item} decisions={decisions} today={today} owner={owner}
        canSample={canAdvanceSourcing(item.status, 'sample_ordered')}
        canDeliver={canAdvanceSourcing(item.status, 'delivered')}
        canInstall={canAdvanceSourcing(item.status, 'installed')} />
    </div>
  </li>;
}

export function SourcingView({ projects, items, decisions, links, owner, notice, focus, today, unavailable }: {
  projects: SourcingProject[];
  items: SourcingItem[];
  decisions: SourcingDecisionOption[];
  links: { project_id: string; expires_at: string }[];
  owner: boolean;
  notice?: string;
  focus?: string;
  today: string;
  unavailable?: boolean;
}) {
  const activeItems = items.filter((item) => !item.voided_at);
  const voidedItems = items.filter((item) => item.voided_at);
  const boards = projects
    .map((project) => ({ ...project, items: activeItems.filter((item) => item.project_id === project.id) }))
    .filter((board) => board.items.length > 0)
    .sort((a, b) => (a.id === focus ? -1 : b.id === focus ? 1 : 0));
  const defaultProject = focus && projects.some((project) => project.id === focus) ? focus : projects[0]?.id;
  const summary = procurementSummary(activeItems, today);
  const groups = buyingGroups(activeItems);
  const projectNames = new Map(projects.map((project) => [project.id, project.title]));

  return <>
    <header className="page-heading">
      <div>
        <p className="eyebrow">Procurement</p>
        <h1>Furniture and finishes<span className="period">.</span></h1>
        <p>Plan quantities, samples, orders and delivery dates. See what is late and what is ready to buy.</p>
      </div>
    </header>

    {unavailable && <p className="notice" role="alert">Some procurement records could not be loaded. Refresh to try again.</p>}
    {notice && notices[notice] && <p className="notice" role={goodNotice(notice) ? 'status' : 'alert'}>{notices[notice]}</p>}

    <section className={styles.summary} aria-label="Procurement summary">
      <div><small>Open items</small><strong>{summary.open}</strong></div>
      <div data-tone={summary.late ? 'failed' : undefined}><small>Late</small><strong>{summary.late}</strong></div>
      <div data-tone={summary.unconfirmed ? 'review' : undefined}><small>Delivery not confirmed</small><strong>{summary.unconfirmed}</strong></div>
      <div><small>Committed value</small><strong>{formatSourcingTotal(summary.committedPence, summary.committedUnpriced)}</strong></div>
    </section>

    <section className="panel" id="add">
      <AddSourcingForm projects={projects} decisions={decisions} defaultProject={defaultProject} startOpen={!activeItems.length} />
    </section>

    {boards.length === 0
      ? <section className="panel"><div className="empty">
        <h2>No products yet.</h2>
        <p>Add the first product link above. It will appear here under its project and room.</p>
      </div></section>
      : boards.map((board) => <section className="panel" id={`project-${board.id}`} key={board.id}>
        <div className="panel-heading">
          <div><p className="eyebrow">Procurement schedule</p><h2>{board.title}</h2></div>
          <span className="status">{board.items.length} {board.items.length === 1 ? 'item' : 'items'}</span>
        </div>
        <div className="project-card-body">
          {owner && <ShareForm project={board.id} active={links.some((link) => link.project_id === board.id)} />}
          {[...new Set(board.items.map((item) => item.room))].map((room) => <div className={styles.room} key={room}>
            <h3>{room}</h3>
            <ul className={styles.items}>
              {board.items.filter((item) => item.room === room).map((item) =>
                <ItemCard item={item} decisions={decisions} today={today} owner={owner} key={item.id} />)}
            </ul>
          </div>)}
        </div>
      </section>)}

    {groups.length > 0 && <section className="panel" id="buying">
      <div className="panel-heading">
        <div><p className="eyebrow">Buying view</p><h2>By supplier</h2></div>
        <span className="status">{groups.length} {groups.length === 1 ? 'supplier' : 'suppliers'}</span>
      </div>
      <div className="project-card-body">
        {groups.map((group) => <div className={styles.buyingGroup} key={group.supplier}>
          <div className={styles.buyingHead}>
            <h3>{group.supplier}</h3>
            <strong>{formatSourcingTotal(group.totalPence, group.unpriced)}</strong>
          </div>
          <ul className={styles.buyingList}>
            {group.items.map((item) => <li key={item.id}>
              <div>
                <strong>{item.title}</strong>
                <small>{projectNames.get(item.project_id) ?? 'Project'} · {item.room} · {formatSourcingQuantity(item)}</small>
              </div>
              <div>
                <small>Needed {formatSourcingDate(item.needed_on)}</small>
                <small>Expected {formatSourcingDate(item.expected_on)}</small>
              </div>
              <span className="status" data-status={sourcingStatusTone(item.status)}>{sourcingStatusLabel[item.status]}</span>
              <strong>{formatSourcingLine(item)}</strong>
            </li>)}
          </ul>
        </div>)}
      </div>
    </section>}

    {owner && voidedItems.length > 0 && <details className={`panel ${styles.voided}`} id="voided">
      <summary>Voided items ({voidedItems.length})</summary>
      <div className="project-card-body">
        <ul className={styles.voidedList}>
          {voidedItems.map((item) => <li key={item.id}>
            <strong>{item.title}</strong>
            <span>{projectNames.get(item.project_id) ?? 'Project'} · {item.room}</span>
            <small>{item.void_reason}</small>
          </li>)}
        </ul>
      </div>
    </details>}
  </>;
}
