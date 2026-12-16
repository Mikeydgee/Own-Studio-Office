import { estimatePrompt, type ClientEstimateRange } from '../../../../lib/client-estimate';
import { sessionClient } from '../../../../lib/supabase';
import { londonTime } from '../../../../lib/studio-time';
import { changeStatus, clientReviewPrice, quoteVat, type ClientReviewBundle, type ClientReviewItem } from '../../../../lib/client-review';
import { requestVariation, respondReview } from './actions';

function ExactTerms({ review }: { review: Pick<ClientReviewItem, 'scope' | 'drawing_ref' | 'schedule_effect' | 'amount_pence' | 'vat_basis' | 'response_by'> }) {
  return <dl className="proposal-list">
    <div><dt>Scope</dt><dd>{review.scope}</dd></div>
    <div><dt>Drawing or design issue</dt><dd>{review.drawing_ref}</dd></div>
    <div><dt>Effect on timing</dt><dd>{review.schedule_effect}</dd></div>
    <div><dt>Price</dt><dd>{review.amount_pence === null ? 'This decision does not authorise spending'
      : `${clientReviewPrice.format(review.amount_pence / 100)} · ${review.vat_basis ? quoteVat[review.vat_basis] : 'VAT unspecified'}`}</dd></div>
    {review.response_by && <div><dt>Respond by</dt><dd>{review.response_by}</dd></div>}
  </dl>;
}

const estimateDate = new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeZone:'UTC'});
function showEstimateDate(value: string | null) {
  const time = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(time) ? estimateDate.format(time) : 'date unavailable';
}

export async function ClientReviews({ project, bundle }: { project: string; bundle: ClientReviewBundle | null }) {
  const estimates = new Map<string,ClientEstimateRange>();
  if (bundle?.variations.some((request) => request.status === 'requested')) {
    try {
      const db = await sessionClient();
      const { data,error } = await db.rpc('studio_client_variation_estimates',{p_project:project});
      if (!error) for (const range of (data ?? []) as ClientEstimateRange[]) estimates.set(range.variation_id,range);
    } catch {
      // An optional estimate read must not conceal the actual decision record.
    }
  }
  // The approval RPC permits a response through the entire London deadline day.
  const today = londonTime().date;
  return <>
    <section className="panel" id="client-decisions" aria-labelledby="client-decisions-heading">
      <h2 id="client-decisions-heading">Design decisions and quotes</h2>
      {bundle === null ? <p>Decisions are temporarily unavailable.</p>
        : bundle.reviews.length ? <ul className="enquiry-list">{bundle.reviews.map((review) => <li key={review.id}>
          <h3>{review.title} · Revision {review.revision}</h3>
          <ExactTerms review={review} />
          {review.outcome ? <p>{review.outcome === 'accepted' ? 'Accepted' : 'Declined'}. See the receipt below.</p>
            : review.response_by && review.response_by < today
            ? <p>The response deadline has passed. Ask the studio for an updated revision.</p>
            : <form className="stack" action={respondReview}>
              <input type="hidden" name="project" value={project} />
              <input type="hidden" name="review" value={review.id} />
              <input type="hidden" name="revision" value={review.revision} />
              <div className="project-buttons">
                <button className="button" name="decision" value="accepted">Accept revision {review.revision}</button>
                <button className="button secondary" name="decision" value="declined">Decline revision {review.revision}</button>
              </div>
            </form>}
          {!review.variation_id && <details>
            <summary>Request a change to this item</summary>
            <form className="stack" action={requestVariation}>
              <input type="hidden" name="project" value={project} />
              <input type="hidden" name="review" value={review.id} />
              <input type="hidden" name="revision" value={review.revision} />
              <label>What would you like to change? <textarea name="note" rows={3} maxLength={1200} required /></label>
              <p>This request does not approve any price or work.</p>
              <button className="button secondary">Record change request</button>
            </form>
          </details>}
        </li>)}</ul> : <p>No decisions or firm quotes have been shared.</p>}
      {!!bundle?.variations.length && <>
        <h3>Your change requests</h3>
        <ul className="enquiry-list">{bundle.variations.map((variation) => {
          const range = estimates.get(variation.id);
          return <li key={variation.id}>
            <strong>{changeStatus[variation.status]}</strong><p>{variation.note}</p>
            {variation.status === 'requested' && (range?.state === 'ready' && range.low_pence !== null && range.high_pence !== null
              ? <div>
                <p><strong>Provisional supply-only estimate:</strong> {clientReviewPrice.format(range.low_pence / 100)} to {clientReviewPrice.format(range.high_pence / 100)} ({range.vat_treatment === 'included' ? 'VAT included' : 'VAT not applicable'}).</p>
                <p>Current item price checked {showEstimateDate(range.checked_on)}; recheck after {showEstimateDate(range.valid_until)}. Delivery and installation are not included. Not a firm quote or approval to proceed.</p>
              </div>
              : <p><strong>Price pending.</strong> {range ? estimatePrompt[range.reason] : 'The studio has not shared a verified estimate.'}</p>)}
          </li>;
        })}</ul>
      </>}
    </section>
    {!!bundle?.receipts.length && <section className="panel" aria-labelledby="client-receipts">
      <h2 id="client-receipts">Decision receipts</h2>
      {bundle.receipts.map((receipt) => <details key={`${receipt.id}:${receipt.revision}`}>
        <summary>{receipt.title} · Revision {receipt.revision} · {receipt.outcome}</summary>
        <p>{receipt.client_name} · {new Intl.DateTimeFormat('en-GB',{ dateStyle:'medium',timeStyle:'short',timeZone:'Europe/London' }).format(new Date(receipt.responded_at))}</p>
        <ExactTerms review={receipt} />
      </details>)}
    </section>}
  </>;
}
