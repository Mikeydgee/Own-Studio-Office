import Link from 'next/link';
import { ArrowRight, Plus } from 'lucide-react';
import { SectionTabs } from '../daybook/SectionTabs';
import { customerHref } from '../../lib/customer';
import { formatPounds, growthDate } from '../../lib/growth';
import { enquiryLane, ukDate, type Enquiry, type EnquirySummary } from '../../lib/studio';
import { enquiryStatuses, type EnquiryProgress } from '../../lib/enquiry-pipeline';
import {
  defaultValidUntil, quoteDocumentStatusLabels, quoteEmailBody, quoteEmailSubject, quoteSendState,
  type QuoteDocumentRecord
} from '../../lib/quote-document';
import { compileProposal, createQuoteDocument, decideProposal, recordEnquiryQuote, recordResponseObligation, runQualification, sendQuoteDocument, skipEnquiryLead, updateEnquiry } from './actions';
import { formatPence } from '../../lib/rollout/shared';

type RolloutFlags = { F03: boolean; F09: boolean; F12: boolean };
const asArray = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
import { retryMail } from '../mail-actions';
import { mailDeliveryLabel, mailRetryNoticeOk, mailRetryNotices } from '../../lib/mail-retry';

const accountLabels = {
  matched: 'Matching account',
  unmatched: 'No matching account',
  unavailable: 'Email unavailable',
  ambiguous: 'Multiple matching profiles'
};

function EnquiryDetail({ enquiry, preview, owner, progress, count, documents = [], outbound, outboundIssue, today, obligation, qualification, proposalBases = [], brief, flags }: {
  enquiry: Enquiry; preview?: boolean; owner?: boolean; progress?: EnquiryProgress; count?: number;
  documents?: QuoteDocumentRecord[]; outbound?: boolean; outboundIssue?: string; today: string;
  obligation?: Record<string, unknown> | null; qualification?: Record<string, unknown> | null;
  proposalBases?: Record<string, unknown>[]; brief?: Record<string, unknown> | null; flags?: RolloutFlags;
}) {
  const lane = enquiryLane(enquiry.enquiry_type);
  const params = new URLSearchParams({ new: '1', enquiry: enquiry.id, reference: enquiry.reference, lane, assignee: 'pam' });
  const status = progress?.status ?? 'new';
  const open = status !== 'won' && status !== 'lost';
  const quote = progress?.quote_pence ?? null;
  const quoteValue = quote === null ? '' : (quote / 100).toFixed(quote % 100 ? 2 : 0);
  const latestDocument = documents[0];
  const sendState = quoteSendState(latestDocument, Boolean(outbound));
  const sentOn = progress?.quote_sent_on ?? today;
  const defaultItem = `Design services${enquiry.enquiry_type ? ` — ${enquiry.enquiry_type}` : ''}`;
  return <section className="review panel" id="enquiry-detail" aria-labelledby="enquiry-title">
    <div className="panel-heading">
      <div><p className="eyebrow">{enquiry.reference}{enquiry.status && ` · ${enquiry.status}`}</p><h2 id="enquiry-title">{enquiry.contact_name
        ? <Link className="customer-link" href={customerHref(enquiry.contact_name, enquiry.email, preview)}>{enquiry.contact_name}</Link>
        : 'Website enquiry'}</h2></div>
      {!preview && <div className="project-buttons">
        <Link href={`/projects/new?enquiry=${encodeURIComponent(enquiry.id)}`} className="button"><Plus size={15} aria-hidden /> New project</Link>
        <Link href={`/?${params}#new-task`} className="button secondary">New task</Link>
      </div>}
    </div>
    <div className="review-columns">
      <div>
        <h3>Contact</h3>
        <dl className="enquiry-contact">
          <div><dt>Email</dt><dd>{enquiry.email || '—'}</dd></div>
          <div><dt>Phone</dt><dd>{enquiry.phone || '—'}</dd></div>
          <div><dt>Business</dt><dd>{enquiry.company || '—'}</dd></div>
          <div><dt>Own. account</dt><dd>{accountLabels[enquiry.account_match]}{enquiry.account_status && ` · ${enquiry.account_status}`}</dd></div>
        </dl>
      </div>
      <div><h3>Enquiry brief</h3><p className="prose">{enquiry.brief || 'No brief was supplied with this enquiry.'}</p></div>
    </div>
    {!preview && <div className="review-actions">
      <p><strong>{enquiryStatuses[status]}</strong> · {count ?? 0} linked {(count ?? 0) === 1 ? 'task' : 'tasks'}</p>
      {owner ? <div className="enquiry-pipeline">
        <form action={updateEnquiry} className="stack">
          <input type="hidden" name="enquiry" value={enquiry.id} />
          <label>Pipeline status<select name="status" defaultValue={status}>{Object.entries(enquiryStatuses).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
          <label>Owner’s note<textarea name="note" rows={3} maxLength={2000} defaultValue={progress?.owner_note ?? ''} /></label>
          <button className="button secondary">Save pipeline</button>
        </form>

        {open && <div className="enquiry-quote">
          <h3>Quote sent</h3>
          {quote !== null
            ? <p><strong>{formatPounds(quote)}</strong> quote{progress?.quote_sent_on ? ` · sent ${growthDate(progress.quote_sent_on)}` : ''}.</p>
            : <p className="muted">No quote is recorded yet.</p>}
          <form action={recordEnquiryQuote} className="stack">
            <input type="hidden" name="enquiry" value={enquiry.id} />
            <div className="form-grid">
              <label>Quote amount (£)<input name="amount" inputMode="decimal" required defaultValue={quoteValue} placeholder="2400" /></label>
              <label>Sent date<input name="sent_on" type="date" required defaultValue={progress?.quote_sent_on ?? today} /></label>
            </div>
            <button className="button secondary">Save quote</button>
          </form>
          <p className="muted">Saving a quote moves the pipeline to Quoted. The five-day nudge counts from the sent date.</p>
        </div>}

        {open && <div className="enquiry-quote" id="quote-documents">
          <h3>Proposal PDF</h3>
          {documents.length > 0
            ? <ul className="quote-document-list">{documents.map((document) => <li key={document.id}>
              <div>
                <strong>Version {document.version}</strong>
                <small>{formatPounds(document.total_pence)} · sent {growthDate(document.sent_on)} · valid until {growthDate(document.valid_until)}</small>
                {document.delivery_status && <small className="muted">Delivery: {mailDeliveryLabel(document.delivery_status)}</small>}
                {document.status === 'attention' && document.failure_reason && <small className="muted">{document.failure_reason}</small>}
                {document.status === 'attention' && document.mail_id && <form action={retryMail}>
                  <input type="hidden" name="mail" value={document.mail_id} />
                  <input type="hidden" name="view" value="quote" />
                  <input type="hidden" name="enquiry" value={enquiry.id} />
                  <button className="button secondary">Retry send</button>
                </form>}
              </div>
              <span className="status" data-status={document.status === 'sent' ? 'done' : document.status === 'attention' ? 'failed' : 'review'}>
                {quoteDocumentStatusLabels[document.status]}
              </span>
              <a className="text-link" href={`/api/quotes/${document.id}`}>Download PDF</a>
            </li>)}</ul>
            : <p className="muted">No proposal PDF is stored yet. The quote amount above becomes the first line.</p>}

          {(sendState === 'ready' || sendState === 'email-off') && latestDocument && <details className="growth-edit">
            <summary>Send version {latestDocument.version}</summary>
            {sendState === 'email-off'
              ? <p className="growth-note">Email sending is not configured. The PDF is saved and can be downloaded. {outboundIssue ?? 'Add the sending key in Integrations to queue it.'}</p>
              : <form action={sendQuoteDocument} className="stack">
                <input type="hidden" name="enquiry" value={enquiry.id} />
                <input type="hidden" name="document" value={latestDocument.id} />
                <label>To<input name="recipient" type="email" required maxLength={254} defaultValue={enquiry.email ?? ''} /></label>
                <label>Subject<input name="subject" required maxLength={160}
                  defaultValue={quoteEmailSubject(enquiry.reference, latestDocument.version)} /></label>
                <label>Message<textarea name="body" rows={7} required maxLength={10000}
                  defaultValue={quoteEmailBody({
                    clientName: enquiry.contact_name ?? 'there', reference: enquiry.reference,
                    version: latestDocument.version, totalPence: latestDocument.total_pence,
                    validUntil: latestDocument.valid_until
                  })} /></label>
                <p className="muted">The PDF is attached by the approved email queue. It sends after the owner approves this exact message.</p>
                <label className="checkbox"><input name="confirmed" type="checkbox" value="yes" required /> I approve this exact message and recipient.</label>
                <button className="button">Approve and queue send</button>
              </form>}
          </details>}

          <details className="growth-edit">
            <summary>Create version {(latestDocument?.version ?? 0) + 1}</summary>
            <form action={createQuoteDocument} className="stack">
              <input type="hidden" name="enquiry" value={enquiry.id} />
              <div className="form-grid">
                <label>Client<input name="client_name" required maxLength={120} defaultValue={enquiry.contact_name ?? ''} /></label>
                <label>Project<input name="project_title" required maxLength={160}
                  defaultValue={`${enquiry.enquiry_type || 'Interior design'} project`} /></label>
              </div>
              <label>Scope<textarea name="scope" rows={3} maxLength={2000}
                defaultValue={enquiry.brief?.slice(0, 2000) ?? ''} placeholder="What the quote covers" /></label>
              <fieldset className="form-grid">
                <legend>Lines</legend>
                {[0, 1, 2].map((index) => <div className="form-grid" key={index}>
                  <label>Line {index + 1}<input name={`item_${index}_description`} maxLength={200}
                    defaultValue={index === 0 ? defaultItem : ''} placeholder="Design fee" /></label>
                  <label>Amount (£)<input name={`item_${index}_amount`} inputMode="decimal"
                    defaultValue={index === 0 ? quoteValue : ''} placeholder="2400" /></label>
                </div>)}
              </fieldset>
              <div className="form-grid">
                <label>Quote date<input name="sent_on" type="date" required defaultValue={sentOn} /></label>
                <label>Valid until<input name="valid_until" type="date" required defaultValue={defaultValidUntil(sentOn)} /></label>
              </div>
              <p className="muted">The PDF uses the studio name and the lines above. Each save adds a new version and keeps the earlier ones.</p>
              <button className="button secondary">Create proposal PDF</button>
            </form>
          </details>
        </div>}

        {open && <details className="growth-edit">
          <summary>Not a lead</summary>
          <p className="growth-note">Use this for spam or a supplier. It stops a new lead being created from this enquiry. A lead that has already moved on stays.</p>
          <form action={skipEnquiryLead}>
            <input type="hidden" name="enquiry" value={enquiry.id} />
            <input type="hidden" name="from" value="enquiries" />
            <button className="quiet">Mark as not a lead</button>
          </form>
        </details>}
      </div> : progress?.owner_note && <p className="prose">{progress.owner_note}</p>}
    </div>}
    {!preview && <div className="rollout-panels">
      <section className="panel" id="response-panel" aria-labelledby="response-title">
        <div className="panel-heading"><div><p className="eyebrow">F03 · First response</p><h2 id="response-title">Response obligation</h2></div>
          {obligation && <span className="status" data-status={obligation.state === 'responded' ? 'done' : obligation.state === 'breached' ? 'failed' : 'attention'}>{String(obligation.state)}</span>}</div>
        {!flags?.F03 ? <p className="muted">F03 response obligations are not enabled.</p> : <>
          {obligation ? <dl className="project-facts">
            <div><dt>Received</dt><dd>{String(obligation.received_at ?? '—')}</dd></div>
            <div><dt>Due</dt><dd>{String(obligation.due_at ?? '—')}</dd></div>
            <div><dt>Urgent</dt><dd>{obligation.urgent ? 'Yes — after 16:00' : 'No'}</dd></div>
            <div><dt>State</dt><dd>{String(obligation.state)}</dd></div>
          </dl> : <p className="muted">No response obligation yet. London working hours are 09:00–17:00. Leads arriving outside hours are due 10:00 the next working day; 12 leads at 10:00 all get the same-day deadline.</p>}
          <form action={recordResponseObligation} className="stack">
            <input type="hidden" name="enquiry" value={enquiry.id} />
            {!obligation && <button className="button" name="action" value="create">Create response obligation</button>}
            {obligation && <>
              <div className="project-buttons">
                <button className="button secondary" name="action" value="acknowledge">Acknowledge</button>
                <button className="button secondary" name="action" value="exclude">Exclude as spam</button>
              </div>
              <label>Response evidence<input name="evidence_ref" maxLength={200} placeholder="Call note, sent email reference or message ID" /></label>
              <button className="button" name="action" value="respond">Record first response</button>
            </>}
          </form>
          <p className="muted"><Link href="/follow-ups#due">Open the due list</Link></p>
        </>}
      </section>

      <section className="panel" id="qualification-panel" aria-labelledby="qualification-title">
        <div className="panel-heading"><div><p className="eyebrow">F09 · Qualification</p><h2 id="qualification-title">Lead fit and gaps</h2></div>
          {qualification && <span className="status" data-status={qualification.fit === 'match' ? 'done' : qualification.fit === 'conflict' ? 'failed' : 'attention'}>{String(qualification.fit)}</span>}</div>
        {!flags?.F09 ? <p className="muted">F09 qualification is not enabled.</p> : <>
          {qualification ? <>
            <p><strong>{String(qualification.recommendation ?? 'manual_review')}</strong> · {String(qualification.fit)}</p>
            {asArray(qualification.missing_keys).length > 0 && <p className="muted">Missing: {asArray(qualification.missing_keys).join(', ')}</p>}
            {asArray(qualification.reasons).length > 0 && <p className="muted">Reasons: {asArray(qualification.reasons).join(', ')}</p>}
            {qualification.override_reason ? <p className="notice">Owner override: {String(qualification.override_reason)}</p> : null}
            <details><summary>Extracted facts and evidence</summary><pre className="muted">{JSON.stringify(qualification.facts ?? [], null, 2)}</pre></details>
          </> : <p className="muted">No qualification has been run. Staff can prepare; John resolves exceptions. Leads are never auto-rejected.</p>}
          <form action={runQualification} className="stack">
            <input type="hidden" name="enquiry" value={enquiry.id} />
            <label>Extra notes for this check<textarea name="notes" rows={2} maxLength={2000} placeholder="Optional context from a call or email" /></label>
            {owner && <div className="form-grid">
              <label>Owner override<select name="override_fit" defaultValue="match"><option value="match">Match</option><option value="clarification">Clarification</option><option value="conflict">Conflict</option><option value="manual">Manual</option></select></label>
              <label>Override reason<input name="override_reason" maxLength={400} placeholder="Why the fit is changed" /></label>
            </div>}
            <button className="button secondary">Run qualification</button>
          </form>
        </>}
      </section>

      <section className="panel" id="proposal-panel" aria-labelledby="proposal-title">
        <div className="panel-heading"><div><p className="eyebrow">F12 · Proposal and fee pack</p><h2 id="proposal-title">Proposal basis</h2></div></div>
        {!flags?.F12 ? <p className="muted">F12 proposal compilation is not enabled.</p> : <>
          {brief ? <p className="muted">Brief v{String(brief.version)} · {brief.approved_by ? 'approved' : 'awaiting owner approval'}</p>
            : <p className="muted">No consultation brief found. Capture and approve a brief in Bookings first.</p>}
          {proposalBases.length > 0 ? <ul className="quote-document-list">{proposalBases.map((row) => <li key={String(row.id)}>
            <div><strong>Version {String(row.quote_version)} · {formatPence(Number(row.total_pence ?? 0))}</strong>
              <small>{String(row.state)} · PDF proof {String(row.pdf_hash ?? '').slice(0, 12)}</small></div>
            {owner && <form action={decideProposal} className="stack">
              <input type="hidden" name="proposal" value={String(row.id)} />
              <input type="hidden" name="enquiry" value={enquiry.id} />
              <label>Decision evidence<input name="evidence_ref" maxLength={300} placeholder="Client acceptance email or note reference" /></label>
              <div className="project-buttons">
                <button className="button secondary" name="decision" value="queued">Approve to issue</button>
                <button className="button secondary" name="decision" value="accepted">Record acceptance</button>
                <button className="button secondary" name="decision" value="declined">Record decline</button>
              </div>
            </form>}
          </li>)}</ul> : <p className="muted">No proposal basis compiled yet.</p>}
          <details className="growth-edit"><summary>Compile proposal from approved brief</summary>
            <form action={compileProposal} className="stack">
              <input type="hidden" name="enquiry" value={enquiry.id} />
              <label>Fee line description<input name="fee_description" maxLength={160} defaultValue={`Design services${enquiry.enquiry_type ? ` — ${enquiry.enquiry_type}` : ''}`} /></label>
              <div className="form-grid">
                <label>Quantity<input name="fee_quantity" inputMode="decimal" defaultValue="1" /></label>
                <label>Unit price (£)<input name="fee_unit_price" inputMode="decimal" placeholder="125.00" /></label>
              </div>
              <p className="muted">The approved service policy supplies VAT and minimum rules. A stale brief or missing policy blocks issue.</p>
              <button className="button secondary">Compile proposal</button>
            </form>
          </details>
        </>}
      </section>
    </div>}
  </section>;
}

export function Enquiries({ rows, selected, configured, unavailable, requested, preview, owner, notice, pipelineError, progress = {}, counts = {}, documents = [], outbound = false, outboundIssue, mailNotice, today = new Date().toISOString().slice(0, 10), obligations = {}, qualification = null, proposalBases = [], brief = null, flags }: {
  rows: EnquirySummary[]; selected?: Enquiry | null; configured: boolean; unavailable?: boolean; requested?: boolean; preview?: boolean;
  owner?: boolean; notice?: string; pipelineError?: boolean; progress?: Record<string, EnquiryProgress>; counts?: Record<string, number>;
  documents?: QuoteDocumentRecord[]; outbound?: boolean; outboundIssue?: string; mailNotice?: string; today?: string;
  obligations?: Record<string, Record<string, unknown>>; qualification?: Record<string, unknown> | null;
  proposalBases?: Record<string, unknown>[]; brief?: Record<string, unknown> | null; flags?: RolloutFlags;
}) {
  const root = preview ? '/preview?view=enquiries&' : '/enquiries?';
  return <>
    <header className="page-heading"><div><p className="eyebrow">Own. Interior Design</p>
      <h1>Enquiries<span className="period" aria-hidden="true" /></h1><p>Website submissions, contact details and studio briefs.</p></div>
    </header>
    {!preview && <SectionTabs section="clients" active="enquiries" owner={Boolean(owner)} />}
    {(pipelineError || notice === 'error') && <p className="notice" role="alert">The pipeline could not be updated or loaded.</p>}
    {notice === 'saved' && <p className="notice" role="status">Pipeline updated.</p>}
    {notice === 'quote-saved' && <p className="notice" role="status">Quote saved. The pipeline now says Quoted.</p>}
    {notice === 'quote-invalid' && <p className="notice" role="alert">Check the quote amount and date.</p>}
    {notice === 'quote-failed' && <p className="notice" role="alert">The quote could not be saved. The enquiry may already be won or lost.</p>}
    {notice === 'lead-skipped' && <p className="notice" role="status">Marked as not a lead. Future syncs will not create a lead for this enquiry.</p>}
    {notice === 'lead-skip-failed' && <p className="notice" role="alert">That lead could not be changed. Refresh and try again.</p>}
    {notice === 'quote-created' && <p className="notice" role="status">Proposal PDF saved. It is ready to download or send.</p>}
    {notice === 'quote-source' && <p className="notice" role="alert">The website enquiry could not be read, so the PDF was not made.</p>}
    {notice === 'quote-storage' && <p className="notice" role="alert">The PDF could not be stored. Check the Supabase keys in Integrations, then try again.</p>}
    {notice === 'quote-pdf-failed' && <p className="notice" role="alert">The proposal PDF could not be saved. Try again.</p>}
    {notice === 'quote-email-off' && <p className="notice" role="alert">Email sending is not configured. The PDF is still saved.</p>}
    {notice === 'quote-queued' && <p className="notice" role="status">Version queued for sending. It sends after the worker takes it.</p>}
    {notice === 'quote-send-duplicate' && <p className="notice" role="alert">This version is already queued.</p>}
    {notice === 'quote-send-invalid' && <p className="notice" role="alert">Check the recipient, subject, message and approval box.</p>}
    {notice === 'quote-send-failed' && <p className="notice" role="alert">The message could not be queued. Try again.</p>}
    {notice === 'response-saved' && <p className="notice" role="status">Response obligation updated.</p>}
    {notice === 'response-evidence' && <p className="notice" role="alert">Add evidence of the response before stopping the clock.</p>}
    {notice === 'response-failed' && <p className="notice" role="alert">The response obligation could not be saved.</p>}
    {notice === 'qualification-saved' && <p className="notice" role="status">Qualification saved. The SLA is unchanged.</p>}
    {notice === 'qualification-failed' && <p className="notice" role="alert">Qualification could not be saved.</p>}
    {notice === 'proposal-saved' && <p className="notice" role="status">Proposal basis compiled. Owner approval is required before issue.</p>}
    {notice === 'proposal-blocked' && <p className="notice" role="alert">The proposal is blocked. Check the approved brief, policy, VAT and fee lines.</p>}
    {notice === 'proposal-brief-missing' && <p className="notice" role="alert">No consultation brief exists for this enquiry yet.</p>}
    {notice === 'proposal-policy-missing' && <p className="notice" role="alert">No approved service policy exists yet.</p>}
    {notice === 'proposal-lines-missing' && <p className="notice" role="alert">Add a fee line or record a quote amount first.</p>}
    {notice === 'proposal-failed' && <p className="notice" role="alert">The proposal basis could not be saved.</p>}
    {notice === 'proposal-decided' && <p className="notice" role="status">Proposal decision saved.</p>}
    {notice === 'proposal-decision-failed' && <p className="notice" role="alert">The proposal decision could not be saved. Acceptance needs evidence.</p>}
    {notice === 'proposal-missing' && <p className="notice" role="alert">That proposal basis was not found.</p>}
    {notice === 'feature-off' && <p className="notice" role="alert">That feature is not enabled for this session.</p>}
    {mailNotice && mailRetryNotices[mailNotice] && <p className="notice" role={mailRetryNoticeOk(mailNotice) ? 'status' : 'alert'}>{mailRetryNotices[mailNotice]}</p>}
    {selected && <EnquiryDetail enquiry={selected} preview={preview} owner={owner} progress={progress[selected.id]}
      count={counts[selected.id]} documents={documents} outbound={outbound} outboundIssue={outboundIssue} today={today}
      obligation={obligations[selected.id] ?? null} qualification={qualification} proposalBases={proposalBases} brief={brief} flags={flags} />}
    {requested && !selected && !unavailable && configured && <p className="notice">This enquiry is unavailable.</p>}
    <section className="panel" aria-labelledby="enquiries-title">
      <div className="panel-heading"><div><p className="eyebrow">Read-only feed</p><h2 id="enquiries-title">Website enquiries</h2></div></div>
      {!configured ? <p className="empty">Connect the Own. enquiry feed in Integrations.</p>
        : unavailable ? <p className="empty" role="alert">The enquiry feed is unavailable. Check connection settings.</p>
        : rows.length ? <ul className="enquiry-list">{rows.map((enquiry) => {
          const progressRow = progress[enquiry.id];
          return <li key={enquiry.id}>
            <Link href={`${root}enquiry=${encodeURIComponent(enquiry.id)}#enquiry-detail`} className="enquiry-row" prefetch={false}>
              <div><small>{enquiry.reference}</small><strong>{enquiry.contact_name || 'Website enquiry'}</strong></div>
              <div><small>Type</small><strong>{enquiry.enquiry_type || '—'}</strong></div>
              <div>
                <small>{enquiry.received_at ? ukDate.format(new Date(enquiry.received_at)) : 'Received date unavailable'}</small>
                <strong>{enquiryStatuses[progressRow?.status ?? 'new']}</strong>
                {owner && progressRow?.quote_pence != null && <small>{formatPounds(progressRow.quote_pence)} quote</small>}
              </div>
              <span className="text-link">View enquiry <ArrowRight size={15} aria-hidden /></span>
            </Link>
          </li>;
        })}</ul> : <p className="empty">There are no website enquiries in the feed.</p>}
    </section>
  </>;
}
