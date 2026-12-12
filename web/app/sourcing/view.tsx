import Link from 'next/link';
import { ExternalLink, Image as ImageIcon, Link2, Plus } from 'lucide-react';
import {
  formatSourcingPrice, sourcingStatusLabel, type SourcingItem, type SourcingProject
} from '../../lib/sourcing';
import { addSourcingItem, orderSourcingItem, setSourcingDecision } from './actions';
import { ShareForm } from './share-form';
import styles from './sourcing.module.css';

const notices: Record<string, string> = {
  added: 'Product saved to the board.',
  updated: 'The product status is updated.',
  ordered: 'Order reference saved.',
  invalid: 'Check the project, room, link, price and product title.',
  price: 'Enter the price in pounds, for example 1250.00.',
  manual: 'The page could not be read. Add the product title by hand and try again.',
  order: 'Add an order reference before you mark this item as ordered.',
  failed: 'The product could not be saved. Try again.'
};

const goodNotice = (notice?: string) => notice === 'added' || notice === 'updated' || notice === 'ordered';

function statusTone(status: SourcingItem['status']) {
  if (status === 'declined') return 'failed';
  if (status === 'approved' || status === 'ordered') return 'done';
  return undefined;
}

function ItemCard({ item }: { item: SourcingItem }) {
  return <li className={styles.item}>
    {item.image_url
      ? <img className={styles.image} src={item.image_url} alt="" loading="lazy" referrerPolicy="no-referrer" />
      : <span className={styles.imageFallback}><ImageIcon size={20} aria-hidden /></span>}
    <div className={styles.itemBody}>
      <div className={styles.itemTop}>
        <span className="status" data-status={statusTone(item.status)}>{sourcingStatusLabel[item.status]}</span>
        <span className={styles.roomTag}>{item.room}</span>
      </div>
      <a className={styles.itemTitle} href={item.url} target="_blank" rel="noreferrer">
        {item.title}<ExternalLink size={12} aria-hidden />
      </a>
      <p className={styles.meta}>{[
        item.supplier,
        formatSourcingPrice(item.price_pence),
        item.lead_time ? `Lead time ${item.lead_time}` : null
      ].filter(Boolean).join(' · ')}</p>
      {item.client_note && <p className={styles.note}>Client note: {item.client_note}</p>}
      {item.decided_by_name && item.status !== 'proposed' && <p className={styles.note}>
        {item.status === 'ordered' ? 'Approved' : sourcingStatusLabel[item.status]} by {item.decided_by_name}.
      </p>}
      {item.status === 'proposed' && <form className={styles.inlineForm} action={setSourcingDecision}>
        <input type="hidden" name="item" value={item.id} />
        <input type="hidden" name="project" value={item.project_id} />
        <button className="text-link" name="decision" value="approved">Approve</button>
        <button className="text-link" name="decision" value="declined">Decline</button>
      </form>}
      {item.status === 'approved' && <form className={styles.orderForm} action={orderSourcingItem}>
        <input type="hidden" name="item" value={item.id} />
        <input type="hidden" name="project" value={item.project_id} />
        <label className="sr-only" htmlFor={`order-${item.id}`}>Order reference</label>
        <input id={`order-${item.id}`} name="order_ref" required maxLength={120} placeholder="Order reference" />
        <button className="button secondary">Mark ordered</button>
      </form>}
      {item.status === 'ordered' && item.order_ref && <p className={styles.note}>Order {item.order_ref}</p>}
    </div>
  </li>;
}

export function SourcingView({ projects, items, links, owner, notice, focus, unavailable }: {
  projects: SourcingProject[];
  items: SourcingItem[];
  links: { project_id: string; expires_at: string }[];
  owner: boolean;
  notice?: string;
  focus?: string;
  unavailable?: boolean;
}) {
  const boards = projects
    .map((project) => ({ ...project, items: items.filter((item) => item.project_id === project.id) }))
    .filter((board) => board.items.length > 0)
    .sort((a, b) => (a.id === focus ? -1 : b.id === focus ? 1 : 0));
  const defaultProject = focus && projects.some((project) => project.id === focus) ? focus : projects[0]?.id;

  return <>
    <header className="page-heading">
      <div>
        <p className="eyebrow">Sourcing</p>
        <h1>Product board<span className="period">.</span></h1>
        <p>Collect the pieces for each room, share the board and turn approvals into orders.</p>
      </div>
    </header>

    {unavailable && <p className="notice" role="alert">Some sourcing records could not be loaded. Refresh to try again.</p>}
    {notice && notices[notice] && <p className="notice" role={goodNotice(notice) ? 'status' : 'alert'}>{notices[notice]}</p>}

    <section className="panel" id="add">
      <details className={styles.add} open={!items.length}>
        <summary className={styles.addSummary}><Plus size={16} aria-hidden /> Add a product link</summary>
        {projects.length === 0
          ? <div className={styles.addForm}><p className="muted">Create a project first. <Link className="text-link" href="/projects/new">New project</Link></p></div>
          : <form className={`stack ${styles.addForm}`} action={addSourcingItem}>
            <div className="form-grid">
              <label>Project<select name="project" required defaultValue={defaultProject}>
                {projects.map((project) => <option value={project.id} key={project.id}>{project.title}</option>)}
              </select></label>
              <label>Room<input name="room" required maxLength={80} placeholder="Living room" /></label>
            </div>
            <label>Product link<input name="url" type="url" required maxLength={2048} placeholder="https://www.example.com/product" /></label>
            <label>Product title if the page cannot be read<input name="title" maxLength={160} placeholder="Oak reading chair" /></label>
            <div className="form-grid">
              <label>Supplier<input name="supplier" maxLength={160} placeholder="Read from the page when possible" /></label>
              <label>Price in pounds<input name="price" inputMode="decimal" maxLength={20} placeholder="1250.00" /></label>
              <label>Lead time<input name="lead_time" maxLength={120} placeholder="6 weeks" /></label>
            </div>
            <p className="muted">The Desk reads the page title, main image, price and supplier when it can. The link must be public HTTPS.</p>
            <button className="button"><Link2 size={15} aria-hidden /> Add product</button>
          </form>}
      </details>
    </section>

    {boards.length === 0
      ? <section className="panel"><div className="empty">
        <h2>No products yet.</h2>
        <p>Add the first product link above. It will appear here under its project and room.</p>
      </div></section>
      : boards.map((board) => <section className="panel" id={`project-${board.id}`} key={board.id}>
        <div className="panel-heading">
          <div><p className="eyebrow">Sourcing board</p><h2>{board.title}</h2></div>
          <span className="status">{board.items.length} {board.items.length === 1 ? 'piece' : 'pieces'}</span>
        </div>
        <div className="project-card-body">
          {owner && <ShareForm project={board.id} active={links.some((link) => link.project_id === board.id)} />}
          {[...new Set(board.items.map((item) => item.room))].map((room) => <div className={styles.room} key={room}>
            <h3>{room}</h3>
            <ul className={styles.items}>
              {board.items.filter((item) => item.room === room).map((item) => <ItemCard item={item} key={item.id} />)}
            </ul>
          </div>)}
        </div>
      </section>)}
  </>;
}
