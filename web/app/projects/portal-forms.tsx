'use client';

import { useActionState } from 'react';
import { ArrowUpRight, Eye, FilePlus2, Lock, MessageSquarePlus, ReceiptText, ShieldCheck, X } from 'lucide-react';
import {
  paymentLabels, paymentStatuses, type ClientLinkPreview, type PortalProject
} from '../../lib/client-portal';
import { showProjectDate, type ProjectPanelState } from '../../lib/project';
import {
  addPortalUpdate, setDecisionVisibility, setProjectEnquiry, setProjectPayment, setUpdateVisibility,
  type PaymentState, type PortalUpdateState
} from './portal-actions';
import { ClientLinkForm } from './client-link-form';
import { ProjectDialog } from './dialog';
import { useProjectPanel } from './panel-state';
import styles from './projects.module.css';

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
  detail?: string | null;
  status: string;
  client_visible: boolean;
  needed_by: string | null;
}

export interface PortalProjectView extends PortalProject {
  current_stage: number;
  progress: number;
}

const PANELS = ['portal-update', 'portal-payment', 'portal-enquiry'] as const;

const notices: Record<string, string> = {
  update: 'Client update saved. Visible updates appear on the project link straight away.',
  payment: 'Internal payment note saved.',
  enquiry: 'Quote enquiry linked.',
  visibility: 'Client visibility saved.',
  invalid: 'Check the update, image link or fields and try again.',
  failed: 'The change could not be saved. Refresh and try again.',
  owner: 'Only the studio owner can change the internal payment note.'
};

const dateText = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London'
});

function UpdateForm({ project, onCancel }: { project: string; onCancel: () => void }) {
  const [state, action, pending] = useActionState(addPortalUpdate, {} as PortalUpdateState);
  const entered = state.values;
  return <form action={action} className="stack">
    <p className="prose">Visible updates appear on the client link straight away. Hide an update to keep it on the studio record only.</p>
    <input type="hidden" name="project" value={project} />
    <label>Title<input name="title" required maxLength={160} defaultValue={entered?.title ?? ''} autoFocus placeholder="Kitchen samples have arrived" /></label>
    <label>Note<textarea name="note" required maxLength={2000} rows={4} defaultValue={entered?.note ?? ''} placeholder="What has changed, and what happens next?" /></label>
    <label>Photo link (HTTPS, optional)<input name="image_url" type="url" maxLength={2048} defaultValue={entered?.image_url ?? ''} placeholder="https://…" /></label>
    {state.error && <p className="notice" role="alert">{state.error}</p>}
    <div className={styles.formActions}>
      <button className="button" disabled={pending}>{pending ? 'Saving…' : 'Save update'}</button>
      <button type="button" className="button secondary" onClick={onCancel} disabled={pending}>Cancel</button>
    </div>
  </form>;
}

function PaymentForm({ project, current, onCancel }: { project: string; current: string; onCancel: () => void }) {
  const [state, action, pending] = useActionState(setProjectPayment, {} as PaymentState);
  return <form action={action} className="stack">
    <p className="prose">This internal note stays on the studio record only. The payment line clients see is worked out from Finance invoices, not from this note. Costs are never shown to clients.</p>
    <input type="hidden" name="project" value={project} />
    <label>Internal note<select name="payment_status" defaultValue={state.values?.payment_status ?? current} autoFocus>
      {paymentStatuses.map((status) => <option key={status} value={status}>{paymentLabels[status]}</option>)}
    </select></label>
    <p className="muted"><Lock size={13} aria-hidden /> Owner only.</p>
    {state.error && <p className="notice" role="alert">{state.error}</p>}
    <div className={styles.formActions}>
      <button className="button" disabled={pending}>{pending ? 'Saving…' : 'Save internal note'}</button>
      <button type="button" className="button secondary" onClick={onCancel} disabled={pending}>Cancel</button>
    </div>
  </form>;
}

export function ClientPortalPanel({ project, updates, decisions, decisionsUnavailable, enquiries, enquiriesUnavailable = false, sourceEnquiryId, owner, notice, linkStep, hasLink, expiresAt, clientPreview, initialPanel }: {
  project: PortalProjectView;
  updates: PortalUpdateRow[] | null;
  decisions: PortalDecisionRow[];
  decisionsUnavailable?: boolean;
  enquiries: { id: string; reference: string; contact_name: string | null }[];
  enquiriesUnavailable?: boolean;
  sourceEnquiryId: string | null;
  owner: boolean;
  notice?: string;
  linkStep?: string;
  hasLink?: boolean;
  expiresAt?: string | null;
  clientPreview: ClientLinkPreview;
  initialPanel?: ProjectPanelState | null;
}) {
  const { open, openPanel, close } = useProjectPanel(project.id, PANELS, initialPanel);
  const visibleUpdates = (updates ?? []).filter((update) => update.visible).length;
  const shownDecisions = decisions.filter((decision) => decision.client_visible).length;

  return <>
    <section className="panel" id="client-portal" aria-labelledby="client-portal-title">
      <div className="panel-heading">
        <div><p className="eyebrow">Client view</p><h2 id="client-portal-title">Project portal</h2></div>
        <span className="status">{clientPreview.payment}</span>
      </div>
      {notice && notices[notice] && <p className={`notice ${styles.inlineNotice}`} role={notice === 'invalid' || notice === 'failed' || notice === 'owner' ? 'alert' : 'status'}>{notices[notice]}</p>}
      <div className={`project-card-body ${styles.stack}`}>
        <p className="muted">The client link shows visible updates and client-visible decisions, the latest quote status, the payment line from Finance invoices and sign-off. It never shows costs, internal notes or supplier data.</p>
        <dl className={styles.summaryTiles}>
          <div><dt>Visible updates</dt><dd>{updates === null ? 'Unavailable' : `${visibleUpdates} of ${updates.length}`}</dd></div>
          <div><dt>Decisions shown</dt><dd>{decisionsUnavailable ? 'Unavailable' : `${shownDecisions} of ${decisions.length} open`}</dd></div>
          <div><dt>Payment</dt><dd>{clientPreview.payment}</dd></div>
        </dl>
        <div className={styles.cardActions}>
          <button type="button" className="button" onClick={() => openPanel('portal-update', { hash: 'client-portal' })}>
            <MessageSquarePlus size={15} aria-hidden /> Add client update
          </button>
          <button type="button" className="button secondary" onClick={() => openPanel('portal-enquiry', { hash: 'client-portal' })}>
            <FilePlus2 size={15} aria-hidden /> Link quote enquiry
          </button>
          {owner && <button type="button" className="button secondary" onClick={() => openPanel('portal-payment', { hash: 'client-portal' })}>
            <ReceiptText size={15} aria-hidden /> Internal payment note
          </button>}
        </div>
        {!owner && <p className="muted"><Lock size={13} aria-hidden /> Only the studio owner can change the internal payment note. The client payment line comes from Finance invoices.</p>}

        <div>
          <h3>Updates</h3>
          {updates === null
            ? <p role="status" className="notice">Client updates could not be loaded. Refresh the page and try again.</p>
            : updates.length === 0
              ? <p className={styles.emptyText}>No client updates yet. Add the first one so the client can follow progress.</p>
              : <ul className={styles.cardList}>
                {updates.map((update) => <li key={update.id} className={styles.card} data-tone={update.visible ? 'clear' : 'info'}>
                  <div className={styles.cardHead}>
                    <div className={styles.cardTitle}>
                      <small className="eyebrow">{dateText.format(new Date(update.created_at))}</small>
                      <h3>{update.title}</h3>
                    </div>
                    <span className="status" data-status={update.visible ? 'done' : undefined}>{update.visible ? 'Visible to client' : 'Hidden'}</span>
                  </div>
                  <p className="prose">{update.note}</p>
                  <div className={styles.cardActions}>
                    {update.image_url && <a className="text-link" href={update.image_url} target="_blank" rel="noreferrer">Photo link <ArrowUpRight size={13} aria-hidden /></a>}
                    <form action={setUpdateVisibility}>
                      <input type="hidden" name="project" value={project.id} />
                      <input type="hidden" name="update" value={update.id} />
                      <input type="hidden" name="visible" value={update.visible ? 'no' : 'yes'} />
                      <button className="button secondary">{update.visible ? <><Eye size={14} aria-hidden /> Hide from client</> : <><Eye size={14} aria-hidden /> Show to client</>}</button>
                    </form>
                  </div>
                </li>)}
              </ul>}
        </div>

        <div>
          <h3>Decisions the client can see</h3>
          {decisionsUnavailable
            ? <p role="status" className="notice">Client-visible decisions could not be loaded. Refresh the page and try again.</p>
            : decisions.length === 0
              ? <p className={styles.emptyText}>No open decision. Add one in the decisions register, then show it here.</p>
              : <ul className={styles.cardList}>
                {decisions.map((decision) => <li key={decision.id} className={styles.card} data-tone={decision.client_visible ? 'attention' : 'info'}>
                  <div className={styles.cardHead}>
                    <div className={styles.cardTitle}>
                      <small className="eyebrow">{decision.needed_by ? `Needed by ${showProjectDate(decision.needed_by)}` : 'No deadline'}</small>
                      <h3>{decision.title}</h3>
                    </div>
                    <span className="status" data-status={decision.client_visible ? 'review' : undefined}>{decision.client_visible ? 'Shown to client' : 'Hidden'}</span>
                  </div>
                  {decision.detail && <p className="prose">{decision.detail}</p>}
                  <form className={`${styles.inlineForm} ${styles.cardActions}`} action={setDecisionVisibility}>
                    <input type="hidden" name="project" value={project.id} />
                    <input type="hidden" name="decision" value={decision.id} />
                    <label className="checkbox"><input type="checkbox" name="client_visible" value="yes" defaultChecked={decision.client_visible} /> Show on the client page</label>
                    <button className="button secondary">Save</button>
                  </form>
                </li>)}
              </ul>}
        </div>
        <p className="muted"><ShieldCheck size={13} aria-hidden /> Client decisions and sign-off are recorded in the project history. Sign-off is only open when the project is pending and has no open snags.</p>
      </div>
    </section>

    {owner && <ClientLinkForm id={project.id} step={linkStep} hasLink={hasLink} expiresAt={expiresAt}
      clientPreview={clientPreview} initialPanel={initialPanel} />}

    {open?.panel === 'portal-update' && <ProjectDialog titleId="portal-dialog-title" eyebrow="Project portal" title="Add a client update" wide
      meta={<span>Updates are visible to the client by default. You can hide one afterwards.</span>} onClose={close}>
      <UpdateForm project={project.id} onCancel={close} />
    </ProjectDialog>}
    {open?.panel === 'portal-payment' && <ProjectDialog titleId="portal-dialog-title" eyebrow="Owner only" title="Internal payment note" onClose={close}>
      {owner ? <PaymentForm project={project.id} current={project.payment_status} onCancel={close} />
        : <p className="notice" role="alert">Only the studio owner can change the internal payment note.</p>}
    </ProjectDialog>}
    {open?.panel === 'portal-enquiry' && <ProjectDialog titleId="portal-dialog-title" eyebrow="Project portal" title="Link the quote enquiry"
      meta={<span>The linked enquiry supplies the latest quote version and status. The client never sees the quote amount.</span>} onClose={close}>
      {enquiries.length > 0
        ? <form className="stack" action={setProjectEnquiry}>
          <input type="hidden" name="project" value={project.id} />
          <label>Enquiry<select name="enquiry" defaultValue={sourceEnquiryId ?? ''} autoFocus>
            <option value="">No linked enquiry</option>
            {enquiries.map((enquiry) => <option key={enquiry.id} value={enquiry.id}>
              {enquiry.reference}{enquiry.contact_name ? ` · ${enquiry.contact_name}` : ''}
            </option>)}
          </select></label>
          <p className="muted">The link saves straight away. Staff can link an enquiry; only the client sees the quote status, never the amount.</p>
          <div className={styles.formActions}>
            <button className="button">Save link</button>
            <button type="button" className="button secondary" onClick={close}>Cancel</button>
          </div>
        </form>
        : <div className="stack">
          <p role="status" className="notice">{enquiriesUnavailable
            ? 'The enquiry list could not be loaded right now. Refresh to try again.'
            : 'The enquiry list is unavailable. Connect the website enquiry feed to link a quote.'}</p>
          <div className={styles.formActions}><button type="button" className="button secondary" onClick={close}><X size={14} aria-hidden /> Close</button></div>
        </div>}
    </ProjectDialog>}
  </>;
}
