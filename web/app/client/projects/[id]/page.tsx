import Link from 'next/link';
import { clientPromiseLabels, type SharedPromise } from '../../../../lib/client-promises';
import { ClientHandoverPanel } from './handover';
import type { ClientHandoverBundle } from '../../../../lib/client-handover';
import { ClientReviews } from './reviews';
import { sendPrivateFeedback } from './actions';
import type { ClientReviewBundle } from '../../../../lib/client-review';
import { notFound } from 'next/navigation';
import { clientActor, confirmedMilestoneLabel, stableClientPath, type ClientInvoice, type ClientView } from '../../../../lib/client-viewer';
import { classifyClientRead, isUuid } from '../../../../lib/client-portal';
import { AuthShell } from '../../../auth-shell';
import { clientViewerSession } from '../access';
import { leaveClientViewer } from '../../sign-in/actions';

export const dynamic = 'force-dynamic';
const pounds = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });
const date = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
const displayDate = (value: string) => date.format(new Date(`${value}T12:00:00Z`));

const messages: Record<string,string> = {
  'review-recorded': 'Your decision is recorded. You can see its dated receipt below.',
  'review-changed': 'That revision is no longer open or could not be recorded. Review the latest details.',
  'change-invalid': 'Describe the change before saving your request.',
  'change-requested': 'The studio can now review your change request. It does not authorise work.',
  'feedback-invalid': 'Feedback could not be recorded. You can contact the studio directly.',
  'feedback-saved': 'Your feedback is recorded privately for the studio to review.',
  'handover-invalid': 'This handover is no longer open or you are not the named contact. Check the current details.',
  'handover-signed': 'You acknowledged this handover revision.'
};

export default async function ClientProject({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ status?: string }>;
}) {
  const { id } = await params;
  const { status } = await searchParams;
  if (!isUuid(id)) notFound();
  const db = await clientViewerSession(stableClientPath(id));
  const result = await db.rpc('studio_client_viewer', { p_project: id });
  const read = classifyClientRead(result);
  if (read.state === 'missing') notFound();
  if (read.state === 'unavailable') {
    return <AuthShell>
      <Link className="text-link" href="/client/projects">Your projects</Link>
      <p className="eyebrow">Own. Interior Design</p>
      <h1>This project is temporarily unavailable</h1>
      <section className="panel" role="alert">
        <p>Your project could not be loaded just now. Try again in a moment.</p>
        <div className="project-buttons">
          <a className="button secondary" href={stableClientPath(id)}>Try again</a>
          <a className="text-link" href="mailto:desk@ownsupport.co.uk">Email the studio</a>
        </div>
      </section>
    </AuthShell>;
  }
  const viewer = read.data as ClientView;
  // Separate fail-closed DTO with the same named access check. Do not impersonate
  // a studio owner or fall back to selecting private finance tables.
  const [invoiceResult, reviewResult, handoverResult, promiseResult] = await Promise.all([
    db.rpc('studio_client_invoice_summary', { p_project: id }),
    db.rpc('studio_client_review_bundle', { p_project: id, p_owner: false }),
    db.rpc('studio_client_handover_bundle', { p_project: id, p_owner: false }),
    db.rpc('studio_client_viewer_promises', { p_project: id })
  ]);
  const reviews = reviewResult.error ? null : reviewResult.data as ClientReviewBundle | null;
  const invoices = (invoiceResult.data ?? []) as ClientInvoice[];
  const promises = (promiseResult.data ?? []) as SharedPromise[];

  return <AuthShell>
    <Link className="text-link" href="/client/projects">Your projects</Link>
    <p className="eyebrow">Own. Interior Design</p>
    <h1>{viewer.title}</h1>
    {status && messages[status] && <p className="notice" role="status">{messages[status]}</p>}
    {viewer.summary && <p>{viewer.summary}</p>}
    <section className="panel" aria-labelledby="client-next-step"><h2 id="client-next-step">Next step</h2>
      {viewer.next_step ? <p>{clientActor(viewer.next_actor)}: {viewer.next_step}</p> : <p>The studio hasn’t shared a next step yet.</p>}
    </section>
    <section className="panel" aria-labelledby="client-milestones"><h2 id="client-milestones">Milestones</h2>
      {viewer.milestones.length ? <ul className="enquiry-list">
        {viewer.milestones.map((item) => <li key={item.id}>
          <strong>{item.title}</strong>
          <div>{confirmedMilestoneLabel(item.certainty)}: {displayDate(item.start_on)}
            {item.end_on && ` to ${displayDate(item.end_on)}`} · {clientActor(item.owner_side)}</div>
          {item.client_note && <p>{item.client_note}</p>}
        </li>)}
      </ul> : <p>The studio hasn’t shared any milestone dates yet.</p>}
    </section>
    {promiseResult.error ? <p role="status">Shared promises are temporarily unavailable.</p> :
      promises.length > 0 && <section className="panel" aria-labelledby="client-promises">
        <h2 id="client-promises">Studio commitments</h2>
        <ul className="enquiry-list">{promises.map((promise, index) => <li key={index}>
          <strong>{promise.title}</strong>
          <p>{promise.next_step}</p><small>{clientPromiseLabels[promise.state]} · Due {displayDate(promise.due_on)}</small>
        </li>)}</ul>
      </section>}
    <ClientReviews project={id} bundle={reviews} />
    <section className="panel" aria-labelledby="client-invoices"><h2 id="client-invoices">Invoices</h2>
      {invoiceResult.error ? <p role="status">Invoice information is temporarily unavailable.</p>
        : invoices.length ? <ul className="enquiry-list">{invoices.map((invoice) => <li key={invoice.invoice_id}>
          <strong>{invoice.reference ?? 'Invoice'}</strong> · Issued {displayDate(invoice.issued_on)}
          {invoice.due_on && <> · due {displayDate(invoice.due_on)}</>}
          <div>{pounds.format(invoice.total_pence / 100)} total · {pounds.format(invoice.settled_pence / 100)} settled · {pounds.format(invoice.outstanding_pence / 100)} outstanding</div>
        </li>)}</ul> : <p>No invoices are shared for this project.</p>}
    </section>
    <ClientHandoverPanel project={id} bundle={handoverResult.error ? null : handoverResult.data as ClientHandoverBundle | null} />
    <section className="panel" id="client-feedback" aria-labelledby="client-feedback-heading">
      <h2 id="client-feedback-heading">Share something privately</h2>
      <p>Your feedback is visible to the studio only, not to other project members.</p>
      <form className="stack" action={sendPrivateFeedback}>
        <input type="hidden" name="project" value={id} />
        <label>What should we know? <textarea name="note" rows={3} required maxLength={1200} /></label>
        <button className="button secondary">Send private feedback to the studio</button>
      </form>
    </section>
    <form action={leaveClientViewer}><button className="button secondary">Sign out</button></form>
  </AuthShell>;
}
