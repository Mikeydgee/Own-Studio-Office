import type { ClientEstimateAdmin, ClientEstimateRange } from '../../../../lib/client-estimate';
import { estimatePrompt } from '../../../../lib/client-estimate';
import { clientReviewPrice } from '../../../../lib/client-review';
import { approveEstimatePolicy, verifyEstimateInputs } from './actions';

export function EstimatePolicyControls({ project, admin }: { project: string; admin: ClientEstimateAdmin | null }) {
  if (!admin) return <p>Optional provisional pricing is temporarily unavailable. Do not infer a price.</p>;
  return <details>
    <summary>Optional provisional estimate policy</summary>
    {admin.policy && <p>Current policy revision {admin.policy.version} · valid until {admin.policy.valid_until}.</p>}
    <form action={approveEstimatePolicy} className="stack">
      <input type="hidden" name="project" value={project} />
      <input type="hidden" name="version" value={admin.policy?.version ?? 0} />
      <label>Lower uplift on the verified net amount (%) <input name="low" inputMode="decimal" required /></label>
      <label>Upper uplift on the verified net amount (%) <input name="high" inputMode="decimal" required /></label>
      <label>VAT treatment <select name="vat" defaultValue="" required>
        <option value="" disabled>Confirm from the evidence</option>
        <option value="included">Include VAT in the displayed band</option>
        <option value="not_applicable">VAT does not apply</option>
      </select></label>
      <label>Verified VAT rate (%) <input name="rate" inputMode="decimal" required /></label>
      <label>Effective date <input name="starts" type="date" required /></label>
      <label>Valid until <input name="expires" type="date" required /></label>
      <label>Private policy and VAT evidence reference <input name="evidence" required maxLength={500} /></label>
      <p>Set a range policy for verified goods only. Enter a checked VAT basis; the Desk does not choose one. Versions are kept and any request using an old policy loses its provisional figure until checked again.</p>
      <button className="button secondary">Approve estimate policy revision</button>
    </form>
  </details>;
}

export function EstimateInputControls({ project, request, admin }: { project: string; request: string; admin: ClientEstimateAdmin | null }) {
  if (!admin) return null;
  const range: ClientEstimateRange | undefined = admin.ranges.find((entry) => entry.variation_id === request);
  return <details>
    <summary>Verify inputs for optional provisional estimate</summary>
    {range?.state === 'ready' && range.low_pence !== null && range.high_pence !== null
      ? <p>Client range: {clientReviewPrice.format(range.low_pence/100)} to {clientReviewPrice.format(range.high_pence/100)} (non-binding).</p>
      : <p>{range ? estimatePrompt[range.reason] : 'No current verified range.'}</p>}
    {!admin.policy ? <p>Approve a dated estimate policy and VAT basis first.</p>
      : !admin.items.length ? <p>No current approved sourcing revision has a recorded quantity for this project. Do not estimate from memory.</p>
        : <form action={verifyEstimateInputs} className="stack">
          <input type="hidden" name="project" value={project} />
          <input type="hidden" name="request" value={request} />
          <input type="hidden" name="policy" value={admin.policy.version} />
          <label>Exact approved sourcing item and quantity <select name="item" defaultValue="" required>
            <option value="" disabled>Choose the item in this request</option>
            {admin.items.map((item) => <option value={`${item.id}:${item.revision}`} key={item.id}>
              {item.title} · Revision {item.revision} · {item.quantity} units
            </option>)}
          </select></label>
          <label>Private verified net unit cost in GBP (before VAT) <input name="net_unit" inputMode="decimal" required maxLength={20} /></label>
          <label>Checked against supplier evidence on <input name="checked_on" type="date" required /></label>
          <label>Evidence valid until <input name="expires" type="date" required /></label>
          <label>Private evidence reference <input name="evidence" required maxLength={500} /></label>
          <label><input name="attested" type="checkbox" value="yes" required /> I checked the exact item and quantity, and independently verified this private net unit cost from the dated evidence. The range is supply-only.</label>
          <p>The board price is a separate display figure and is never used here. If a private net unit cost cannot be verified, keep the range pending.</p>
          <button className="button secondary">Verify inputs for non-binding range</button>
        </form>}
  </details>;
}
