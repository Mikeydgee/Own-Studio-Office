import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireMember } from '../../../../lib/access';
import { featureVisible } from '../../../../lib/rollout/flags';
import { isUuid, londonToday } from '../../../../lib/rollout/shared';
import { Shell } from '../../../shell';
import { approveUpdatePack, markUpdateDelivered, prepareUpdateAction, publishUpdatePack } from './actions';

export const dynamic = 'force-dynamic';

const notices: Record<string, { text: string; error?: boolean }> = {
  prepared: { text: 'Update pack prepared. Review both previews before approval.' },
  approved: { text: 'Update pack approved. Delivery is still queued until a channel confirms receipt.' },
  published: { text: 'Update pack marked published. Queued is not received; confirm delivery separately.' },
  delivered: { text: 'Delivery receipt recorded.' },
  'delivery-failed': { text: 'The pack was saved, but a delivery row could not be written.', error: true },
  denied: { text: 'Only John can approve or publish a client update.', error: true },
  disabled: { text: 'F20 is not enabled for this user.', error: true },
  invalid: { text: 'Check the period and update fields.', error: true },
  failed: { text: 'The update pack could not be saved.', error: true }
};

export default async function ProjectUpdatesPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notice?: string }>;
}) {
  const [{ id }, query, member] = await Promise.all([params, searchParams, requireMember()]);
  const { db, owner, uid, aal } = member;
  if (!isUuid(id)) notFound();
  const actor = { uid, role: owner ? 'owner' : 'staff', owner, enabled: true, aal };
  if (!featureVisible('F20', actor, process.env)) {
    return <Shell active="projects" owner={owner}>
      <header className="page-heading"><div><h1>Weekly client updates<span className="period" aria-hidden="true" /></h1>
        <p>F20 is not enabled for this user.</p></div></header>
    </Shell>;
  }
  const [projectResult, packsResult, membershipsResult] = await Promise.all([
    db.from('studio_projects').select('id,title,client_name,current_stage,status,intake_client_id').eq('id', id).maybeSingle(),
    db.from('studio_update_pack').select('*').eq('project_id', id)
      .order('period_end', { ascending: false }).order('version', { ascending: false }).limit(30),
    db.from('studio_client_memberships').select('project_id,user_id,email,display_name,revoked_at,expires_at')
      .eq('project_id', id).limit(100)
  ]);
  if (!projectResult.data && !projectResult.error) notFound();
  const packs = (packsResult.data ?? []) as Record<string, unknown>[];
  const packIds = packs.map((pack) => String(pack.id));
  const deliveriesResult = packIds.length
    ? await db.from('studio_update_delivery').select('*').in('pack_id', packIds).limit(200)
    : { data: [] as Record<string, unknown>[], error: null };
  const deliveries = (deliveriesResult.data ?? []) as Record<string, unknown>[];
  const memberships = (membershipsResult.data ?? []) as Record<string, unknown>[];
  const message = query.notice ? notices[query.notice] : undefined;

  return <Shell active="projects" owner={owner}>
    <header className="page-heading"><div>
      <Link className="text-link" href={`/projects/${id}`}>Back to project</Link>
      <p className="eyebrow">Delivery and capacity</p>
      <h1>Weekly client updates<span className="period" aria-hidden="true" /></h1>
      <p>{String(projectResult.data?.title ?? 'Project')} · Client-safe previews are built before any narration. Private margin, supplier negotiations and internal notes never enter a pack.</p>
    </div></header>
    {message && <p className={message.error ? 'notice' : 'security-notice'} role={message.error ? 'alert' : 'status'}>{message.text}</p>}
    {packsResult.error || membershipsResult.error ? <p role="alert" className="notice">Update records are unavailable. Apply the rollout migration and refresh.</p> : null}
    <section className="panel">
      <div className="panel-heading"><h2>Prepare an update pack</h2><span className="status">{memberships.length} audience member(s)</span></div>
      <form className="stack" action={prepareUpdateAction}>
        <input type="hidden" name="project" value={id} />
        <div className="form-grid">
          <label>Period end<input name="period_end" type="date" required defaultValue={londonToday()} /></label>
          <label>Audience reference<input name="audience_ref" required maxLength={160} defaultValue="project-clients" /></label>
          <label>Change kind<select name="change_kind" defaultValue="current_work">
            <option value="milestone">Completed milestone</option><option value="current_work">Current work</option>
            <option value="decision">Client decision</option><option value="delivery">Confirmed delivery change</option>
            <option value="budget">Approved budget change</option><option value="appointment">Next appointment</option>
            <option value="delivery_note">Verified delivery note</option>
          </select></label>
          <label>Occurred on<input name="occurred_on" type="date" defaultValue={londonToday()} /></label>
        </div>
        <label>Title<input name="change_title" maxLength={140} placeholder="Kitchen drawings issued" /></label>
        <label>Client-safe detail<textarea name="change_text" rows={2} maxLength={600} /></label>
        <div className="form-grid">
          <label className="checkbox"><input type="checkbox" name="verified" value="yes" defaultChecked /> Verified</label>
          <label className="checkbox"><input type="checkbox" name="approved" value="yes" /> Budget change approved</label>
          <label className="checkbox"><input type="checkbox" name="confirmed" value="yes" defaultChecked /> Delivery/appointment confirmed</label>
          <label className="checkbox"><input type="checkbox" name="urgent" value="yes" /> Urgent — immediate owner review</label>
        </div>
        <button className="button">Prepare previews</button>
      </form>
    </section>
    <section className="panel">
      <div className="panel-heading"><h2>Update packs</h2><span className="status">{packs.length}</span></div>
      {packs.length === 0 ? <p className="empty">No update pack has been prepared for this project.</p>
        : <ul className="enquiry-list">{packs.map((pack) => {
          const packDeliveries = deliveries.filter((delivery) => delivery.pack_id === pack.id);
          return <li key={String(pack.id)}>
            <div className="enquiry-row">
              <div><small>Week ending {String(pack.period_end)} · v{String(pack.version)}</small><strong>{String(pack.state)}</strong></div>
              <div><small>Evidence hash</small><strong>{String(pack.evidence_hash).slice(0, 16)}…</strong></div>
              <div><small>Audience hash</small><strong>{String(pack.audience_hash ?? '—').slice(0, 16)}…</strong></div>
              <div><small>Deliveries</small><strong>{packDeliveries.length ? packDeliveries.map((delivery) => `${String(delivery.channel)}:${String(delivery.status)}`).join(' · ') : 'None'}</strong></div>
            </div>
            {typeof pack.email_preview === 'string' && pack.email_preview && <details className="project-source"><summary>Email preview</summary><pre className="code-block">{pack.email_preview}</pre></details>}
            {typeof pack.portal_preview === 'string' && pack.portal_preview && <details className="project-source"><summary>Portal preview</summary><pre className="code-block">{pack.portal_preview}</pre></details>}
            {owner && <div className="stack">
              <div className="project-buttons">
                <form action={approveUpdatePack}><input type="hidden" name="pack" value={String(pack.id)} /><button className="button secondary">Approve pack</button></form>
                <form action={publishUpdatePack}><input type="hidden" name="pack" value={String(pack.id)} /><button className="button">Mark published</button></form>
              </div>
              <form className="stack" action={markUpdateDelivered}>
                <input type="hidden" name="pack" value={String(pack.id)} />
                <div className="form-grid">
                  <label>Channel<select name="channel" defaultValue="portal"><option value="email">Email</option><option value="portal">Portal</option></select></label>
                  <label>Receipt reference<input name="receipt_ref" maxLength={200} placeholder="provider or portal receipt" /></label>
                </div>
                <button className="button secondary">Record delivery receipt</button>
              </form>
            </div>}
          </li>;
        })}</ul>}
    </section>
    <Link className="text-link" href={`/projects/${id}`}>Back to project</Link>
  </Shell>;
}
