import { createHash } from 'node:crypto';
import { notFound } from 'next/navigation';
import { stages } from '../../../lib/project';
import { workerConfigured } from '../../../lib/config';
import {
  canClientSign, classifyClientRead, isPortalToken, portalDocumentPath, portalImagePath,
  portalNoticeIsError, portalNotices, portalPaymentText, safePortal
} from '../../../lib/client-portal';
import { systemClient } from '../../../lib/supabase';
import { AuthShell } from '../../auth-shell';
import { decidePortalDecision, signPortalProject } from './actions';

export const dynamic = 'force-dynamic';

const shortDate = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London'
});

function dateText(value: string | null): string {
  if (!value) return 'No date';
  const date = new Date(value.length === 10 ? `${value}T12:00:00Z` : value);
  return Number.isFinite(date.getTime()) ? shortDate.format(date) : value;
}

const quoteLabels: Record<string, string> = {
  draft: 'In preparation',
  queued: 'Queued to send',
  sent: 'Sent',
  attention: 'Needs studio attention'
};

export default async function ClientStatus({ params, searchParams }: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ notice?: string }>;
}) {
  const [{ token }, { notice }] = await Promise.all([params, searchParams]);
  if (!workerConfigured() || !isPortalToken(token)) notFound();
  const hash = createHash('sha256').update(token).digest('hex');
  const result = await systemClient().rpc('studio_client_portal', { link_hash: hash })
    .maybeSingle<{ portal: unknown }>();
  const read = classifyClientRead(result);
  if (read.state === 'missing') notFound();
  const portal = read.state === 'ready' ? safePortal(read.data.portal) : null;
  if (!portal) {
    return <AuthShell>
      <div className="portal-page">
        <header className="portal-head">
          <p className="eyebrow">Own. Interior Design · Project update</p>
          <h1>This page is temporarily unavailable</h1>
        </header>
        <section className="panel" role="alert">
          <p className="prose">The studio could not load your project update just now. Try again in a moment.</p>
          <div className="project-buttons">
            <a className="button secondary" href={`/client/${token}`}>Try again</a>
            <a className="text-link" href="mailto:desk@ownsupport.co.uk">Email the studio</a>
          </div>
        </section>
      </div>
    </AuthShell>;
  }

  const stage = stages[portal.project.current_stage]?.[0] ?? 'In progress';
  const message = typeof notice === 'string' ? portalNotices[notice] : undefined;
  const signed = portal.project.signoff_status === 'signed';

  return <AuthShell>
    <div className="portal-page">
      <header className="portal-head">
        <p className="eyebrow">Own. Interior Design · Project update</p>
        <h1>{portal.project.title}</h1>
        <p className="muted">{stage} · {portal.project.progress}% complete</p>
        <div aria-hidden style={{ height: 8, background: '#e8e1d7', borderRadius: 999, overflow: 'hidden', margin: '14px 0 18px' }}>
          <span style={{ display: 'block', height: '100%', width: `${portal.project.progress}%`, background: '#8b6f4e' }} />
        </div>
        <p className="prose">{portal.project.next_step}</p>
        {message && <p className="notice" role={portalNoticeIsError(notice) ? 'alert' : 'status'}>{message}</p>}
      </header>

      <section className="panel" id="sign-off" aria-labelledby="sign-off-title">
        <div className="panel-heading">
          <div><p className="eyebrow">Final approval</p><h2 id="sign-off-title">Sign off the project</h2></div>
        </div>
        {signed
          ? <p className="prose">This project was signed off{portal.project.completed_on ? ` on ${dateText(portal.project.completed_on)}` : ''}. Thank you. The studio will be in touch about handover.</p>
          : portal.project.signoff_revision != null && canClientSign(portal.project)
            ? <form action={signPortalProject} className="stack">
                <input type="hidden" name="token" value={token} />
                <input type="hidden" name="revision" value={portal.project.signoff_revision} />
                <p className="prose">Please check the final details. Signing confirms that you approve the completed work and the handover.</p>
                <label>Your name<input name="name" required maxLength={120} autoComplete="name" /></label>
                <label className="checkbox"><input type="checkbox" name="confirm" value="yes" required /> I confirm that I approve the completed project.</label>
                <button className="button">Sign off this project</button>
              </form>
            : <p className="muted">The studio will open sign-off after confirming there are no open snags.</p>}
      </section>

      <section className="panel" aria-labelledby="updates-title">
        <div className="panel-heading">
          <div><p className="eyebrow">Progress</p><h2 id="updates-title">Project updates</h2></div>
        </div>
        {portal.updates.length > 0 ? <div className="stack">
          {portal.updates.map((update) => <article className="stack" key={update.id} style={{ borderTop: '1px solid #e8e1d7', paddingTop: 16 }}>
            <div>
              <h3 style={{ marginBottom: 4 }}>{update.title}</h3>
              <p className="muted" style={{ margin: 0 }}>{dateText(update.created_at)}</p>
            </div>
            {update.image_url && <img src={portalImagePath(token, update.id)} alt={update.title}
              loading="lazy" style={{ width: '100%', height: 'auto', borderRadius: 10, display: 'block' }} />}
            <p className="prose">{update.note}</p>
          </article>)}
        </div> : <p className="muted">No updates have been shared yet.</p>}
      </section>

      <section className="panel" id="documents" aria-labelledby="documents-title">
        <div className="panel-heading">
          <div><p className="eyebrow">Your documents</p><h2 id="documents-title">Issued copies</h2></div>
        </div>
        {portal.documents.length > 0 ? <ul className="enquiry-list">
          {portal.documents.map((document) => <li key={document.id}>
            <a className="enquiry-row" href={portalDocumentPath(token, document.id)}>
              <div><small>{document.number} · Version {document.version}</small><strong>{document.title}</strong></div>
              <div><small>Issued</small><strong>{dateText(document.issued_on)}</strong></div>
              {document.sent_at && <div><small>Sent</small><strong>{dateText(document.sent_at)}</strong></div>}
              <span className="text-link">Open PDF</span>
            </a>
          </li>)}
        </ul> : <p className="muted">No document has been issued to you yet.</p>}
      </section>

      <section className="panel" id="decisions" aria-labelledby="decisions-title">
        <div className="panel-heading">
          <div><p className="eyebrow">Your decisions</p><h2 id="decisions-title">Decisions waiting for you</h2></div>
        </div>
        {portal.decisions.length > 0 ? <div className="stack">
          {portal.decisions.map((decision) => <div className="stack" key={decision.id} style={{ borderTop: '1px solid #e8e1d7', paddingTop: 16 }}>
            <h3 style={{ marginBottom: 4 }}>{decision.title}</h3>
            {decision.needed_by && <p className="muted" style={{ margin: 0 }}>Needed by {dateText(decision.needed_by)}</p>}
            <p className="prose">{decision.detail}</p>
            <form action={decidePortalDecision} className="stack">
              <input type="hidden" name="token" value={token} />
              <input type="hidden" name="decision" value={decision.id} />
              <label>Your name<input name="name" required maxLength={120} autoComplete="name" /></label>
              <label>Note (optional)<textarea name="note" maxLength={500} rows={2} /></label>
              <div className="project-buttons">
                <button className="button" name="outcome" value="approved">Approve</button>
                <button className="button secondary" name="outcome" value="declined">Decline</button>
              </div>
            </form>
          </div>)}
        </div> : <p className="muted">No decision needs your answer today.</p>}
      </section>

      <section className="panel" aria-labelledby="details-title">
        <div className="panel-heading">
          <div><p className="eyebrow">At a glance</p><h2 id="details-title">Quote and payment</h2></div>
        </div>
        <dl className="proposal-list">
          <div><dt>Quote</dt><dd>{portal.quote
            ? `Version ${portal.quote.version} · ${quoteLabels[portal.quote.status] ?? portal.quote.status}`
            : 'No quote is on file for this project.'}</dd></div>
          <div><dt>Payment</dt><dd>{portalPaymentText(portal.project)}</dd></div>
        </dl>
      </section>

      <p className="muted">This page is private to your project link. Reply to your latest studio email if anything needs to change.</p>
    </div>
  </AuthShell>;
}
