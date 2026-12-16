import Link from 'next/link';
import { changeStatus, clientReviewPrice, type ClientCommercialQuote, type ClientReviewBundle, type ClientReviewItem } from '../../../../lib/client-review';
import { confirmVariation, issueReview, linkVariationQuote, recordVariationEstimate } from './actions';

function ReviewIssue({ project, review, variation }: { project: string; review?: ClientReviewItem; variation?: string }) {
  return <form className="stack" action={issueReview}>
    <input type="hidden" name="project" value={project} />
    <input type="hidden" name="review" value={review?.id ?? ''} />
    <input type="hidden" name="prior" value={review?.revision ?? ''} />
    <input type="hidden" name="request" value={variation ?? ''} />
    <label>Client-facing title <input name="title" required maxLength={160} defaultValue={review?.title} /></label>
    <label>What exactly are they deciding? <textarea name="scope" maxLength={2000} rows={3} required defaultValue={review?.scope} /></label>
    <label>Drawing or design issue reference and revision <input name="drawing" required maxLength={160} defaultValue={review?.drawing_ref} /></label>
    <label>Effect on timing <input name="schedule" required maxLength={400} defaultValue={review?.schedule_effect} /></label>
    <label>{variation ? 'Firm quote in GBP' : 'Price in GBP (optional)'} <input name="amount" inputMode="decimal" maxLength={20}
      required={Boolean(variation)} defaultValue={review?.amount_pence == null ? undefined : (review.amount_pence/100).toFixed(2)} /></label>
    <label>VAT basis <select name="vat" defaultValue={review?.vat_basis ?? ''} required={Boolean(variation)}>
      <option value="">Price not stated</option><option value="included">VAT included</option>
      <option value="excluded">VAT excluded</option><option value="not_applicable">VAT not applicable</option>
    </select></label>
    <label>{variation ? 'Firm quote valid until' : 'Response deadline (optional)'} <input name="by" type="date" required={Boolean(variation)}
      defaultValue={review?.response_by ?? undefined} /></label>
    <label>Private verification reference <input name="evidence" required maxLength={300}
      placeholder="Verified drawing, supplier quote or agreed cost evidence" /></label>
    {variation && <p>Use the exact scope from the already sent commercial quote. Include standalone lines for
      <code> Drawing: [exact reference]</code>, <code> Timing: [exact effect]</code>, and either
      <code> VAT included</code> or <code> VAT not applicable</code>. The quote must be linked after the named client accepts this revision.</p>}
    <p>This publishes the exact revision only to the authorised viewer. No email is sent.</p>
    <button className="button">{variation ? 'Issue firm variation quote' : review ? 'Issue updated decision revision' : 'Issue design decision'}</button>
  </form>;
}

export function ReviewAdmin({ project, bundle, commercial }: {
  project: string; bundle: ClientReviewBundle | null; commercial: ClientCommercialQuote[] | null;
}) {
  return <section className="panel" aria-labelledby="studio-client-reviews"><h2 id="studio-client-reviews">Design approvals and variation quotes</h2>
    {!bundle ? <p>Client review records are temporarily unavailable.</p> : <>
      <details><summary>Issue a design decision</summary><ReviewIssue project={project} /></details>
      {bundle.reviews.filter((review) => !review.variation_id).map((review) => <details key={review.id}>
        <summary>{review.title} · Revision {review.revision} · {review.outcome ?? 'Awaiting response'}</summary>
        <ReviewIssue project={project} review={review} />
      </details>)}
      <h3>Client-requested variations</h3>
      {bundle.variations.length ? <ul className="enquiry-list">{bundle.variations.map((variation) => {
        const quote = bundle.reviews.find((review) => review.variation_id === variation.id);
        const eligible = (commercial ?? []).filter((entry) => entry.variation_id === variation.id);
        const link = eligible.find((entry) => entry.linked);
        return <li key={variation.id}>
          <h4>{changeStatus[variation.status]}</h4>
          <p>{variation.note} · Source revision {variation.source_revision}</p>
          {variation.estimate_pence !== null && <p>Provisional estimate: {clientReviewPrice.format(variation.estimate_pence / 100)}.</p>}
          {variation.status === 'requested' && <details>
            <summary>Record a verified-input estimate</summary>
            <form className="stack" action={recordVariationEstimate}>
              <input type="hidden" name="project" value={project} />
              <input type="hidden" name="request" value={variation.id} />
              <label>Provisional GBP <input name="amount" required inputMode="decimal" /></label>
              <label>Private evidence reference <input name="evidence" required maxLength={500} /></label>
              <p>Never publish an estimate based on a guess. Estimates cannot authorise costs or work.</p>
              <button className="button secondary">Show provisional estimate</button>
            </form>
          </details>}
          {['requested','quoted','declined'].includes(variation.status) && <details>
            <summary>{quote ? 'Issue revised firm quote' : 'Issue a firm quote'}</summary>
            <ReviewIssue project={project} review={quote} variation={variation.id} />
          </details>}
          {link && <p>Commercial quote revision {link.quote_version} linked to acceptance of revision {link.accepted_revision}.
            {link.invoice_count > 0 && <> <Link href={`/finance?project=${project}#income`}>View linked invoices in Finance</Link>.</>}
          </p>}
          {variation.status === 'accepted' && quote && !link && (commercial === null
            ? <p>Commercial trace is temporarily unavailable. Do not proceed.</p>
            : eligible.length ? <form className="stack" action={linkVariationQuote}>
              <input type="hidden" name="project" value={project} /><input type="hidden" name="request" value={variation.id} />
              <input type="hidden" name="revision" value={quote.revision} />
              <label>Matching previously sent quote <select name="quote" defaultValue="" required>
                <option value="" disabled>Choose commercial quote revision</option>
                {eligible.map((entry) => <option key={entry.quote_id} value={entry.quote_id}>
                  Revision {entry.quote_version} · {entry.sent_on} · {clientReviewPrice.format(entry.total_pence / 100)}
                </option>)}
              </select></label>
              <button className="button secondary">Link quote to named acceptance</button>
              <p>This only records the evidence link. It does not invoice, order or send.</p>
            </form> : <p>No sent commercial quote matches this exact accepted revision and verified recipient. Nothing is cleared to proceed.</p>)}
          {variation.status === 'accepted' && quote && link && <form className="stack" action={confirmVariation}>
            <input type="hidden" name="project" value={project} /><input type="hidden" name="request" value={variation.id} />
            <input type="hidden" name="revision" value={quote.revision} />
            <button className="button">Record that revision {quote.revision} can proceed</button>
            <p>This does not place an order, charge money or notify the client.</p>
          </form>}
        </li>;
      })}</ul> : <p>No variations have been requested.</p>}
      {bundle.receipts.length > 0 && <p>{bundle.receipts.length} dated client decision {bundle.receipts.length===1?'receipt':'receipts'} on file.</p>}
    </>}
  </section>;
}
