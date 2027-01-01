import Link from 'next/link';
import { notFound } from 'next/navigation';
import { HandoverAdmin } from './handover';
import type { ClientHandoverBundle } from '../../../../lib/client-handover';
import type { ClientEstimateAdmin } from '../../../../lib/client-estimate';
import { ReviewAdmin } from './reviews';
import type { ClientCommercialQuote, ClientReviewBundle } from '../../../../lib/client-review';
import { requireMember } from '../../../../lib/access';
import { isUuid } from '../../../../lib/client-portal';
import { clientViewerEnabled, stableClientPath, type ClientMilestone } from '../../../../lib/client-viewer';
import { Shell } from '../../../shell';
import { grantClientMembership, revokeClientMembership, saveClientMilestone, saveClientSummary } from './actions';

export const dynamic = 'force-dynamic';

interface ClientAdminView {
  project_id: string;
  published: boolean;
  title: string | null;
  summary: string | null;
  next_step: string | null;
  next_actor: 'studio' | 'client' | 'none' | null;
  members: { user_id: string; name: string; email: string; active: boolean; expires_at: string }[];
  milestones: ClientMilestone[];
}

const messages: Record<string, string> = {
  saved: 'Viewer details saved.',
  granted: 'Access granted. The client can sign in at /client/sign-in with this email. No email was sent.',
  'granted-new': 'Client account created and access granted. The client can sign in at /client/sign-in with this email and request a code. No email was sent.',
  'grant-unpublished': 'Access was not granted. Publish the client-facing summary first so the client can sign in.',
  revoked: 'Access revoked.',
  invalid: 'The change could not be saved. Check the fields and try again.',
  'review-issued': 'Client-facing revision published. No email was sent.',
  'estimate-invalid': 'Provisional pricing was not changed. Verify the exact item, policy, evidence and dates.',
  'estimate-policy-saved': 'Estimate policy recorded. Earlier evidence needs rechecking against this revision.',
  'estimate-inputs-verified': 'Inputs verified. A range appears only while all evidence remains current. No firm quote was sent.',
  'variation-confirmed': 'Accepted revision recorded as cleared to proceed. No order or payment was placed.',
  'trace-invalid': 'This quote no longer matches the named acceptance, exact revision or issued terms. Check evidence before proceeding.',
  'trace-linked': 'Existing commercial quote linked. No invoice, order, payment or message was created.',
  'handover-invalid': 'Handover was not published. Confirm the verified contact, close client work and check the current revision.',
  'handover-published': 'Handover published for acknowledgment. No email was sent.',
  'grant-invalid': 'Access was not granted. Check the client email and use a future expiry within one year. An existing account must have a verified email and must not be a studio member.',
  'gate-blocked': 'Not published or issued. A drawing check has not been signed off. Open Drawings and complete the check first.'
};

const alertMessages = new Set([
  'grant-unpublished', 'invalid', 'estimate-invalid', 'trace-invalid', 'handover-invalid', 'grant-invalid', 'gate-blocked'
]);

function MilestoneForm({ project, item }: { project: string; item?: ClientMilestone }) {
  return <form className="stack" action={saveClientMilestone}>
    <input type="hidden" name="project" value={project} />
    <input type="hidden" name="milestone" value={item?.id ?? ''} />
    <label>Client-visible milestone <input name="title" required maxLength={160} defaultValue={item?.title} /></label>
    <label>Date or window start <input name="start" type="date" required defaultValue={item?.start_on} /></label>
    <label>Window end (optional) <input name="end" type="date" defaultValue={item?.end_on ?? undefined} /></label>
    <label>Certainty <select name="certainty" defaultValue={item?.certainty ?? 'estimated'}>
      <option value="estimated">Estimated</option><option value="confirmed">Confirmed</option>
    </select></label>
    <label>Who acts next? <select name="actor" defaultValue={item?.owner_side ?? 'studio'}>
      <option value="studio">Studio</option><option value="client">Client</option><option value="none">No action</option>
    </select></label>
    <label>Client-safe note <textarea name="note" maxLength={600} defaultValue={item?.client_note} rows={2} /></label>
    <button className="button secondary">{item ? 'Update client milestone' : 'Add client milestone'}</button>
  </form>;
}

export default async function ClientViewerAdmin({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ status?: string }>;
}) {
  if (!clientViewerEnabled()) notFound();
  const { id } = await params;
  const { status } = await searchParams;
  if (!isUuid(id)) notFound();
  const { db, owner } = await requireMember();
  if (!owner) notFound();
  const result = await db.rpc('studio_client_viewer_admin', { p_project: id });
  if (result.error || !result.data) notFound();
  const view = result.data as ClientAdminView;
  const [reviewResult, handoverResult, commercialResult, estimateResult] = view.title ? await Promise.all([
    db.rpc('studio_client_review_bundle',{p_project:id,p_owner:true}),
    db.rpc('studio_client_handover_bundle',{p_project:id,p_owner:true}),
    db.rpc('studio_client_variation_commercial_trace',{p_project:id}),
    db.rpc('studio_client_estimate_admin',{p_project:id})
  ]) : [null,null,null,null];
  const reviews = reviewResult && !reviewResult.error ? reviewResult.data as ClientReviewBundle | null : null;

  return <Shell active="projects" owner>
    <Link className="text-link" href={`/projects/${id}`}>Back to project</Link>
    <h1>Client Viewer<span className="period" aria-hidden="true" /></h1>
    <p>Share only what the client should see. Internal project fields are never copied to this page.</p>
    {status && messages[status] && <p role={alertMessages.has(status) ? 'alert' : 'status'} className="notice">{messages[status]}</p>}
    <section className="panel" aria-labelledby="viewer-summary">
      <h2 id="viewer-summary">Client-facing summary</h2>
      <p>{view.published ? 'Published to named project members' : 'Not published'}</p>
      <form className="stack" action={saveClientSummary}>
        <input type="hidden" name="project" value={id} />
        <label>Title <input name="title" required maxLength={160} defaultValue={view.title ?? undefined} /></label>
        <label>Summary <textarea name="summary" rows={3} maxLength={1600} defaultValue={view.summary ?? undefined} /></label>
        <label>Next step <textarea name="next_step" rows={2} maxLength={600} defaultValue={view.next_step ?? undefined} /></label>
        <label>Who acts next? <select name="actor" defaultValue={view.next_actor ?? 'studio'}>
          <option value="studio">Studio</option><option value="client">Client</option><option value="none">No action</option>
        </select></label>
        <div className="project-buttons">
          <button className="button" name="intent" value="publish">Save and publish summary</button>
          <button className="button secondary" name="intent" value="private">Save and keep viewer private</button>
        </div>
      </form>
    </section>
    {view.title && <>
      <section className="panel" aria-labelledby="viewer-members"><h2 id="viewer-members">Named access</h2>
        <p>Add a client’s email and display name. The Desk creates a verified login account if the client does not have one yet. No email is sent. The client signs in at <Link className="text-link" href="/client/sign-in">/client/sign-in</Link> and requests a code with this email.</p>
        <p>After sign-in, the shared project link is <code>{stableClientPath(id)}</code>.</p>
        <form className="stack" action={grantClientMembership}>
          <input type="hidden" name="project" value={id} />
          <label>Display name <input name="name" required maxLength={120} /></label>
          <label>Client email <input name="email" type="email" required maxLength={254} /></label>
          <label>Access expiry <input name="expires" type="date" required /></label>
          <button className="button">Grant project access</button>
        </form>
        <ul className="enquiry-list">{view.members.map((member) => <li key={member.user_id}>
          {member.name} · {member.email} · {member.active ? `Active until ${member.expires_at.slice(0, 10)}` : 'Not active'}
          {member.active && <form action={revokeClientMembership}>
            <input type="hidden" name="project" value={id} /><input type="hidden" name="user" value={member.user_id} />
            <button className="button secondary">Revoke access</button>
          </form>}
        </li>)}</ul>
      </section>
      <section className="panel" aria-labelledby="viewer-milestones"><h2 id="viewer-milestones">Client milestones</h2>
        <p>An estimate is a target window, not a booked date. Saving changes updates the viewer, without emailing.</p>
        {view.milestones.map((item) => <details key={item.id}><summary>Edit {item.title}</summary>
          <MilestoneForm project={id} item={item} />
        </details>)}
        <MilestoneForm project={id} />
      </section>
      <ReviewAdmin project={id} bundle={reviews}
        estimates={estimateResult && !estimateResult.error ? estimateResult.data as ClientEstimateAdmin | null : null}
        commercial={commercialResult && !commercialResult.error ? commercialResult.data as ClientCommercialQuote[] : null} />
      <HandoverAdmin project={id} members={view.members} published={view.published}
        bundle={handoverResult && !handoverResult.error ? handoverResult.data as ClientHandoverBundle | null : null} />
    </>}
  </Shell>;
}
