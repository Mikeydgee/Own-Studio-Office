import { paymentLabels, paymentStatuses, type PortalProject } from '../../lib/client-portal';
import { ClientLinkForm } from './client-link-form';
import { addPortalUpdate, setDecisionVisibility, setProjectEnquiry, setProjectPayment, setUpdateVisibility } from './portal-actions';

export interface PortalUpdateRow {
  id: string;
  title: string;
  note: string;
  image_url: string | null;
  visible: boolean;
  created_at: string;
}

export interface PortalDecisionRow {
  id: string;
  title: string;
  status: string;
  client_visible: boolean;
  needed_by: string | null;
}

const notices: Record<string, string> = {
  update: 'Client update saved. It is visible on the project link.',
  payment: 'Payment status saved.',
  enquiry: 'Quote enquiry linked.',
  visibility: 'Client visibility saved.',
  invalid: 'Check the update, image link or fields and try again.',
  failed: 'The change could not be saved. Refresh and try again.',
  owner: 'The studio owner sets the payment status.'
};

const dateText = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London'
});

export function ClientPortalPanel({ project, updates, decisions, enquiries, enquiriesUnavailable = false, sourceEnquiryId, owner, notice, linkStep }: {
  project: PortalProject;
  updates: PortalUpdateRow[] | null;
  decisions: PortalDecisionRow[];
  enquiries: { id: string; reference: string; contact_name: string | null }[];
  enquiriesUnavailable?: boolean;
  sourceEnquiryId: string | null;
  owner: boolean;
  notice?: string;
  linkStep?: string;
}) {
  return <>
  <section className="panel" id="client-portal" aria-labelledby="client-portal-title">
    <div className="panel-heading">
      <div><p className="eyebrow">Client view</p><h2 id="client-portal-title">Project portal</h2></div>
      <span className="status">{paymentLabels[project.payment_status]}</span>
    </div>
    {notice && notices[notice] && <p className="notice" role={notice === 'invalid' || notice === 'failed' ? 'alert' : 'status'}>{notices[notice]}</p>}
    <p className="muted">The client link shows visible updates and decisions, the latest quote status, payment status and sign-off. It never shows costs, internal notes or supplier data.</p>

    <details className="project-edit">
      <summary>Quote enquiry</summary>
      {enquiries.length > 0
        ? <form className="stack" action={setProjectEnquiry}>
            <input type="hidden" name="project" value={project.id} />
            <label>Enquiry<select name="enquiry" defaultValue={sourceEnquiryId ?? ''}>
              <option value="">No linked enquiry</option>
              {enquiries.map((enquiry) => <option key={enquiry.id} value={enquiry.id}>
                {enquiry.reference}{enquiry.contact_name ? ` · ${enquiry.contact_name}` : ''}
              </option>)}
            </select></label>
            <button className="button secondary">Save link</button>
          </form>
        : <p className="muted">{enquiriesUnavailable
          ? 'The enquiry list could not be loaded right now. Refresh to try again.'
          : 'The enquiry list is unavailable. Connect the website enquiry feed to link a quote.'}</p>}
      <p className="muted">The linked enquiry supplies the latest quote version and status for the client page. The client never sees the quote amount.</p>
    </details>

    <details className="project-edit">
      <summary>Add a client update</summary>
      <form className="stack" action={addPortalUpdate}>
        <input type="hidden" name="project" value={project.id} />
        <label>Title<input name="title" required maxLength={160} placeholder="Kitchen samples have arrived" /></label>
        <label>Note<textarea name="note" required maxLength={2000} rows={4} placeholder="What has changed, and what happens next?" /></label>
        <label>Photo link (HTTPS, optional)<input name="image_url" type="url" maxLength={2048} placeholder="https://…" /></label>
        <button className="button">Save update</button>
      </form>
    </details>

    <div className="project-card-body">
      <h3>Updates</h3>
      {updates === null
        ? <p className="muted">Updates could not be loaded.</p>
        : updates.length === 0
          ? <p className="muted">No updates yet. Add the first one above.</p>
          : <ul className="customer-list">
              {updates.map((update) => <li key={update.id}>
                <strong>{update.title}</strong>
                <span>{dateText.format(new Date(update.created_at))} · {update.visible ? 'Visible to client' : 'Hidden'}</span>
                <small>{update.note.slice(0, 140)}{update.note.length > 140 ? '…' : ''}</small>
                <form action={setUpdateVisibility}>
                  <input type="hidden" name="project" value={project.id} />
                  <input type="hidden" name="update" value={update.id} />
                  <input type="hidden" name="visible" value={update.visible ? 'no' : 'yes'} />
                  <button className="button secondary">{update.visible ? 'Hide from client' : 'Show to client'}</button>
                </form>
              </li>)}
            </ul>}
    </div>

    {owner && <details className="project-edit">
      <summary>Payment status</summary>
      <form className="stack" action={setProjectPayment}>
        <input type="hidden" name="project" value={project.id} />
        <label>Payment<select name="payment_status" defaultValue={project.payment_status}>
          {paymentStatuses.map((status) => <option key={status} value={status}>{paymentLabels[status]}</option>)}
        </select></label>
        <button className="button secondary">Save payment status</button>
      </form>
      <p className="muted">This manual status is used when the project has no accepted-quote invoice. When invoices exist, the client link shows the invoice ledger status and the outstanding balance instead. No payment provider is connected.</p>
    </details>}

    <div className="project-card-body">
      <h3>Decisions the client can see</h3>
      {decisions.length === 0
        ? <p className="muted">No open decision. Add one in the decision register, then show it here.</p>
        : <ul className="customer-list">
            {decisions.map((decision) => <li key={decision.id}>
              <strong>{decision.title}</strong>
              <span>{decision.needed_by ? `Needed by ${decision.needed_by}` : 'No deadline'}</span>
              <form className="project-buttons" action={setDecisionVisibility}>
                <input type="hidden" name="project" value={project.id} />
                <input type="hidden" name="decision" value={decision.id} />
                <label className="checkbox"><input type="checkbox" name="client_visible" value="yes" defaultChecked={decision.client_visible} /> Show on the client page</label>
                <button className="button secondary">Save</button>
              </form>
            </li>)}
          </ul>}
    </div>

    <p className="muted">Client decisions and sign-off are recorded in the project history. Sign-off is only open when the project is pending and has no open snags.</p>
  </section>
  {owner && <ClientLinkForm id={project.id} step={linkStep} />}
  </>;
}
