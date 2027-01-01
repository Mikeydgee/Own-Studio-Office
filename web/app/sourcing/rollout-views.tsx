import Link from 'next/link';
import { compareOffers, type OfferRequirement, type SupplierOffer } from '../../lib/rollout/f17-offers';
import { assessSupply, type SupplyItem } from '../../lib/rollout/f19-procurement';
import { formatPence } from '../../lib/rollout/shared';
import { addSupplierOffer, authoriseSupplierChaser, runSupplyAssessment, selectSupplierOffer } from './rollout-actions';

const notices: Record<string, string> = {
  'offer-saved': 'Supplier offer saved.',
  selected: 'Offer selected for owner review. No order was placed.',
  assessed: 'Supply assessment saved.',
  'chaser-approved': 'Chaser draft authorised for manual sending. Nothing was sent automatically.',
  invalid: 'Check the offer or item details and try again.',
  denied: 'Only the owner can perform that action.',
  failed: 'The change could not be saved. Try again.'
};

function Notice({ notice }: { notice?: string }) {
  if (!notice || !notices[notice]) return null;
  return <p className="notice" role={notice === 'invalid' || notice === 'denied' || notice === 'failed' ? 'alert' : 'status'}>{notices[notice]}</p>;
}

function SourcingTabs({ active }: { active: string }) {
  return <nav className="project-buttons" aria-label="Sourcing rollout views">
    <Link className="text-link" href="/sourcing?view=offers" aria-current={active === 'offers' ? 'page' : undefined}>Supplier offers</Link>
    <Link className="text-link" href="/sourcing?view=risks" aria-current={active === 'risks' ? 'page' : undefined}>Procurement risks</Link>
    <Link className="text-link" href="/sourcing">Procurement schedule</Link>
  </nav>;
}

export function OffersView({ projects, items, offers, requirement, comparison, notice, owner, unavailable = false, incomplete = false }: {
  projects: { id: string; title: string }[];
  items: any[];
  offers: SupplierOffer[];
  requirement: OfferRequirement | null;
  comparison: ReturnType<typeof compareOffers> | null;
  notice?: string;
  owner: boolean;
  unavailable?: boolean;
  incomplete?: boolean;
}) {
  const projectName = new Map(projects.map((project) => [project.id, project.title]));
  return <>
    <header className="page-heading">
      <div><p className="eyebrow">Sourcing · F17</p><h1>Supplier quotations and comparison<span className="period" aria-hidden="true" /></h1>
        <p>Compare verified offers like-for-like. Incomplete or expired offers are never marked cheapest, and no order is placed.</p></div>
    </header>
    <SourcingTabs active="offers" />
    <Notice notice={notice} />
    {unavailable && <p className="notice" role="alert">Sourcing records could not be loaded. Refresh to try again.</p>}
    {!unavailable && incomplete && <p className="notice" role="status">Some sourcing records may be missing because a record limit was reached.</p>}
    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">Requirement</p><h2>Choose a sourcing item</h2></div></div>
      <div className="project-buttons">
        {items.slice(0, 40).map((item) => <Link key={item.id} className="text-link"
          href={`/sourcing?view=offers&requirement=${item.id}`}>{item.title} · {projectName.get(item.project_id) ?? 'Project'}</Link>)}
        {!items.length && !unavailable && <p className="muted">No sourcing items are available.</p>}
      </div>
    </section>
    {requirement && comparison && !unavailable && <section className="panel">
      <div className="panel-heading">
        <div><p className="eyebrow">Comparison</p><h2>{items.find((item) => item.id === requirement.id)?.title ?? 'Requirement'}</h2></div>
        <span className="status" data-status={comparison.cheapest ? 'done' : 'review'}>{comparison.eligibleCount} eligible · {comparison.incompleteCount} incomplete · {comparison.expiredCount} expired</span>
      </div>
      {comparison.ok ? <>
        {comparison.cheapest && <p className="notice notice--quiet" role="status">Cheapest eligible: {comparison.cheapest.supplierName ?? comparison.cheapest.supplierRef} at {formatPence(comparison.cheapest.totalGrossPence)} gross (net {formatPence(comparison.cheapest.totalNetPence)}, VAT {formatPence(comparison.cheapest.totalVatPence)}).</p>}
        {comparison.gaps.length > 0 && <div className="notice" role="alert">{comparison.gaps.map((gap) => <p key={`${gap.offerId ?? 'all'}:${gap.code}`}>{gap.offerId ? `${gap.offerId}: ` : ''}{gap.message}</p>)}</div>}
        <div style={{ overflowX: 'auto' }}><table>
          <thead><tr><th>Supplier</th><th>Status</th><th>Net</th><th>VAT</th><th>Delivery</th><th>Gross</th><th>Lead</th><th>Arrival</th><th>Cheapest</th><th /></tr></thead>
          <tbody>{comparison.comparison.map((row) => <tr key={`${row.offerId}:${row.offerRevision}`}>
            <td>{row.supplierName ?? row.supplierRef}</td><td>{row.status}</td><td>{formatPence(row.totalNetPence)}</td>
            <td>{formatPence(row.totalVatPence)}</td><td>{formatPence(row.deliveryPence)}</td>
            <td>{formatPence(row.totalGrossPence)}</td><td>{row.leadDays ?? '—'}</td><td>{row.arrivalOn ?? '—'}</td>
            <td>{row.isCheapest ? 'Yes' : 'No'}</td>
            <td>{owner && row.status === 'eligible' && <form action={selectSupplierOffer}>
              <input type="hidden" name="requirement" value={requirement.id} />
              <input type="hidden" name="offer" value={row.offerId} />
              <button className="text-link">Select</button>
            </form>}</td>
          </tr>)}</tbody>
        </table></div>
      </> : <p className="notice" role="alert">Comparison unavailable: {comparison.code ?? 'invalid input'}.</p>}
    </section>}
    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">Add offer</p><h2>Verified supplier quotation</h2></div></div>
      <form className="stack" action={addSupplierOffer}>
        <div className="form-grid">
          <label>Project<select name="project" required defaultValue={items.find((item) => item.id === requirement?.id)?.project_id ?? ''}>
            {projects.map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}
          </select></label>
          <label>Requirement<select name="requirement" required defaultValue={requirement?.id ?? ''}>
            {items.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select></label>
          <label>Supplier reference<input name="supplier_ref" required maxLength={120} /></label>
          <label>Supplier name<input name="supplier_name" maxLength={160} /></label>
          <label>Document hash<input name="document_hash" maxLength={128} placeholder="Optional; generated if blank" /></label>
          <label>Expires on<input name="expires_on" type="date" /></label>
          <label>Delivery (£)<input name="delivery" inputMode="decimal" placeholder="0.00" /></label>
          <label>Lead days<input name="lead_days" type="number" min="0" /></label>
          <label>Calendar basis<select name="calendar_basis" defaultValue="calendar"><option value="calendar">Calendar</option><option value="working">Working</option></select></label>
          <label>Status<select name="status" defaultValue="verified"><option value="verified">Verified</option><option value="draft">Draft</option></select></label>
          <label>VAT included<select name="vat_included" defaultValue="0"><option value="0">No</option><option value="1">Yes</option></select></label>
        </div>
        <h3>Line</h3>
        <div className="form-grid">
          <label>SKU<input name="sku" maxLength={80} /></label>
          <label>Description<input name="description" maxLength={200} /></label>
          <label>Finish<input name="finish" maxLength={120} /></label>
          <label>Quantity<input name="quantity" type="number" min="0.0001" step="0.0001" required defaultValue="1" /></label>
          <label>Unit<select name="unit" defaultValue="unit"><option value="unit">Unit</option><option value="pack">Pack</option></select></label>
          <label>Unit basis<select name="unit_basis" defaultValue="unit"><option value="unit">Unit</option><option value="pack">Pack</option></select></label>
          <label>Pack size<input name="pack_size" type="number" min="0.0001" step="0.0001" /></label>
          <label>Unit price (£)<input name="unit_price" inputMode="decimal" required placeholder="125.00" /></label>
          <label>VAT bps<input name="vat_bps" type="number" min="0" max="10000" defaultValue="2000" /></label>
          <label>VAT known<select name="vat_known" defaultValue="1"><option value="1">Yes</option><option value="0">No</option></select></label>
          <label>Line lead days<input name="line_lead_days" type="number" min="0" /></label>
        </div>
        <button className="button">Save offer</button>
      </form>
    </section>
    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">Saved offers</p><h2>Recent supplier quotations</h2></div></div>
      {offers.length ? <ul>{offers.slice(0, 20).map((offer) => <li key={offer.id}>
        {offer.supplierName ?? offer.supplierRef} · {projectName.get(offer.projectId) ?? 'Project'} · rev {offer.revision} · {offer.verified ? 'verified' : 'draft'} · expires {offer.expiresOn ?? '—'} · {offer.lines.length} line(s)
      </li>)}</ul> : <p className="muted">{unavailable ? 'Saved offers could not be loaded.' : 'No supplier offers saved yet.'}</p>}
    </section>
  </>;
}

export function RisksView({ items, selected, assessment, notice, owner, unavailable = false, incomplete = false }: {
  items: SupplyItem[];
  selected: SupplyItem | null;
  assessment: ReturnType<typeof assessSupply> | null;
  notice?: string;
  owner: boolean;
  unavailable?: boolean;
  incomplete?: boolean;
}) {
  return <>
    <header className="page-heading">
      <div><p className="eyebrow">Sourcing · F19</p><h1>Procurement watch and supplier chasers<span className="period" aria-hidden="true" /></h1>
        <p>One active risk per item and kind. Chaser drafts need owner approval and nothing is sent automatically.</p></div>
    </header>
    <SourcingTabs active="risks" />
    <Notice notice={notice} />
    {unavailable && <p className="notice" role="alert">Sourcing records could not be loaded. Refresh to try again.</p>}
    {!unavailable && incomplete && <p className="notice" role="status">Some sourcing records may be missing because a record limit was reached.</p>}
    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">Items</p><h2>Choose an item</h2></div></div>
      <div className="project-buttons">
        {items.slice(0, 40).map((item) => <Link key={item.id} className="text-link"
          href={`/sourcing?view=risks&item=${item.id}`}>{item.title} · {item.status ?? 'planned'}</Link>)}
        {!items.length && !unavailable && <p className="muted">No sourcing items are available.</p>}
      </div>
    </section>
    {selected && assessment && !unavailable && <section className="panel">
      <div className="panel-heading">
        <div><p className="eyebrow">{selected.room ?? 'Item'}</p><h2>{selected.title}</h2></div>
        <span className="status" data-status={assessment.risks?.length ? 'review' : 'done'}>{assessment.ok ? assessment.status : 'invalid'}</span>
      </div>
      {assessment.ok ? <>
        <p className="muted">Order cutoff {assessment.cutoff ?? '—'} · arrival {assessment.arrivalOn ?? '—'} · need by {assessment.needBy ?? '—'} · exposure {formatPence(assessment.costExposurePence)}</p>
        {assessment.risks.length > 0 ? <ul>{assessment.risks.map((risk) => <li key={risk.id}>
          <strong>{risk.riskKind}</strong> · trigger {risk.triggerOn ?? '—'} · {risk.message}
        </li>)}</ul> : <p className="notice" role="status">No open supply risks for this item.</p>}
        {assessment.gaps.length > 0 && <p className="notice notice--quiet" role="status">Missing terms: {assessment.gaps.join(', ')}.</p>}
        {assessment.chaser.suppressed ? <p className="muted">Chaser suppressed: {assessment.chaser.reason}.</p> : <details>
          <summary>Supplier chaser draft (owner approval required)</summary>
          <p><strong>{assessment.chaser.subject}</strong></p>
          <pre style={{ whiteSpace: 'pre-wrap' }}>{assessment.chaser.body}</pre>
          {owner && <form action={authoriseSupplierChaser}>
            <input type="hidden" name="item" value={selected.id} />
            <button className="button">Authorise chaser draft</button>
          </form>}
        </details>}
        {assessment.alternatives.length > 0 && <details><summary>Verified alternatives ({assessment.alternatives.length})</summary>
          <ul>{assessment.alternatives.map((alternative, index) => <li key={`${alternative.itemId ?? index}`}>
            {alternative.title ?? 'Alternative'} · {alternative.supplier ?? 'Supplier'} · {formatPence(alternative.pricePence)} · arrival {alternative.arrivalOn ?? '—'}
          </li>)}</ul>
        </details>}
      </> : <p className="notice" role="alert">Assessment unavailable: {assessment.code ?? 'invalid input'}.</p>}
      <form action={runSupplyAssessment}>
        <input type="hidden" name="item" value={selected.id} />
        <button className="button secondary">Run and save assessment</button>
      </form>
    </section>}
  </>;
}
