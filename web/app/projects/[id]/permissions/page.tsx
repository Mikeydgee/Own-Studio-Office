import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireMember } from '../../../../lib/access';
import { featureVisible } from '../../../../lib/rollout/flags';
import {
  authoriseUse, type AssetRightRecord, type DerivativeRecord
} from '../../../../lib/rollout/f25-rights';
import { isUuid, londonToday } from '../../../../lib/rollout/shared';
import { Shell } from '../../../shell';
import { prepareDerivativeAction, saveAssetRight, withdrawRight } from './actions';

export const dynamic = 'force-dynamic';

const notices: Record<string, { text: string; error?: boolean }> = {
  saved: { text: 'Asset permission recorded.' },
  withdrawn: { text: 'Permission withdrawn. Related derivatives are revoked.' },
  'derivative-saved': { text: 'Derivative review saved.' },
  denied: { text: 'Only John can record or withdraw asset permissions.', error: true },
  disabled: { text: 'F25 is not enabled for this user.', error: true },
  invalid: { text: 'Check the asset, purpose, channel and dates.', error: true },
  conflict: { text: 'That asset permission version already exists.', error: true },
  failed: { text: 'The permission record could not be saved.', error: true }
};

function mapRight(row: Record<string, unknown>): AssetRightRecord {
  return {
    id: String(row.id), assetId: row.asset_id ? String(row.asset_id) : null,
    assetHash: String(row.asset_hash), projectId: row.project_id ? String(row.project_id) : null,
    purpose: String(row.purpose), channel: String(row.channel),
    grantorRef: row.grantor_ref ? String(row.grantor_ref) : null,
    licenceRef: row.licence_ref ? String(row.licence_ref) : null,
    evidenceRef: row.evidence_ref ? String(row.evidence_ref) : null,
    allowedFrom: row.allowed_from ? String(row.allowed_from) : null,
    allowedUntil: row.allowed_until ? String(row.allowed_until) : null,
    revokedAt: row.revoked_at ? String(row.revoked_at) : null,
    state: String(row.state ?? 'available'), version: Number(row.version ?? 1)
  };
}

function mapDerivative(row: Record<string, unknown>): DerivativeRecord {
  let approvedBy: string | null = null;
  if (String(row.review_state) === 'approved') {
    try {
      const note = JSON.parse(String(row.review_note ?? '{}')) as Record<string, unknown>;
      approvedBy = note.approved_by ? String(note.approved_by) : 'owner';
    } catch {
      approvedBy = 'owner';
    }
  }
  return {
    id: String(row.id), parentId: row.parent_id ? String(row.parent_id) : null,
    projectId: row.project_id ? String(row.project_id) : null, assetHash: String(row.asset_hash),
    metadataStripped: row.metadata_stripped === true, reviewState: String(row.review_state ?? 'draft') as DerivativeRecord['reviewState'],
    approvedBy, rightsVersion: row.rights_version ? String(row.rights_version) : null
  };
}

export default async function ProjectPermissionsPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notice?: string; check_asset?: string; check_purpose?: string; check_channel?: string }>;
}) {
  const [{ id }, query, member] = await Promise.all([params, searchParams, requireMember()]);
  const { db, owner, uid, aal } = member;
  if (!isUuid(id)) notFound();
  const actor = { uid, role: owner ? 'owner' : 'staff', owner, enabled: true, aal };
  if (!featureVisible('F25', actor, process.env)) {
    return <Shell active="projects" owner={owner}>
      <header className="page-heading"><div><h1>Portfolio permissions<span className="period" aria-hidden="true" /></h1>
        <p>F25 is not enabled for this user.</p></div></header>
    </Shell>;
  }
  const [projectResult, rightsResult, derivativesResult] = await Promise.all([
    db.from('studio_projects').select('id,title').eq('id', id).maybeSingle(),
    db.from('studio_asset_right').select('*').eq('project_id', id).order('created_at', { ascending: false }).limit(100),
    db.from('studio_derivative').select('*').eq('project_id', id).order('created_at', { ascending: false }).limit(100)
  ]);
  if (!projectResult.data && !projectResult.error) notFound();
  const rightRows = (rightsResult.data ?? []) as Record<string, unknown>[];
  const derivativeRows = (derivativesResult.data ?? []) as Record<string, unknown>[];
  const rights = rightRows.map(mapRight);
  const derivatives = derivativeRows.map((row) => ({
    ...mapDerivative(row),
    parentAssetHash: rights.find((right) => right.id === String(row.parent_id ?? ''))?.assetHash ?? null
  }));
  const checkAsset = query.check_asset?.trim().toLowerCase() ?? '';
  const checkPurpose = query.check_purpose?.trim() ?? '';
  const checkChannel = query.check_channel?.trim() ?? '';
  const checkDerivative = checkAsset ? derivatives.find((item) => item.assetHash.toLowerCase() === checkAsset) ?? null : null;
  const check = checkAsset && checkPurpose && checkChannel
    ? authoriseUse(checkAsset, checkPurpose, checkChannel, londonToday(), { rights, derivative: checkDerivative })
    : null;
  const message = query.notice ? notices[query.notice] : undefined;

  return <Shell active="projects" owner={owner}>
    <header className="page-heading"><div>
      <Link className="text-link" href={`/projects/${id}`}>Back to project</Link>
      <p className="eyebrow">Retention and growth</p>
      <h1>Portfolio permissions<span className="period" aria-hidden="true" /></h1>
      <p>{String(projectResult.data?.title ?? 'Project')} · Default deny. Every use needs documented purpose, channel, dates, evidence and grantor or licence.</p>
    </div></header>
    {message && <p className={message.error ? 'notice' : 'security-notice'} role={message.error ? 'alert' : 'status'}>{message.text}</p>}
    {rightsResult.error || derivativesResult.error ? <p role="alert" className="notice">Permission records are unavailable. Apply the rollout migration and refresh.</p> : null}
    <section className="panel">
      <div className="panel-heading"><h2>Check one use</h2></div>
      <form className="stack" method="get" action={`/projects/${id}/permissions`}>
        <div className="form-grid">
          <label>Asset hash<input name="check_asset" required defaultValue={query.check_asset ?? ''} /></label>
          <label>Purpose<input name="check_purpose" required defaultValue={query.check_purpose ?? ''} placeholder="portfolio" /></label>
          <label>Channel<input name="check_channel" required defaultValue={query.check_channel ?? ''} placeholder="website" /></label>
        </div>
        <button className="button secondary">Check permission</button>
      </form>
      {check && <p className={check.allowed ? 'security-notice' : 'notice'} role={check.allowed ? 'status' : 'alert'}>
        {check.allowed ? `Allowed (${check.basis ?? 'exact'}) until ${check.allowedUntil ?? '—'} · grant ${check.grantRef ?? '—'}` : `Denied: ${check.code} — ${check.reason}`}
      </p>}
    </section>
    <section className="panel">
      <div className="panel-heading"><h2>Recorded permissions</h2><span className="status">{rights.length}</span></div>
      {rights.length === 0 ? <p className="empty">No asset permission is recorded for this project.</p>
        : <ul className="enquiry-list">{rightRows.map((row) => {
          const right = mapRight(row);
          return <li key={right.id!}>
            <div className="enquiry-row">
              <div><small>{right.purpose} · {right.channel}</small><strong>{right.assetHash.slice(0, 24)}…</strong></div>
              <div><small>State</small><strong>{String(right.state)}{right.revokedAt ? ` · ${right.revokedAt.slice(0, 10)}` : ''}</strong></div>
              <div><small>Allowed</small><strong>{right.allowedFrom ?? '—'} to {right.allowedUntil ?? '—'}</strong></div>
              <div><small>Evidence / grantor</small><strong>{right.evidenceRef ?? '—'} · {right.grantorRef ?? right.licenceRef ?? '—'}</strong></div>
            </div>
            {owner && String(right.state) !== 'withdrawn' && <form action={withdrawRight}>
              <input type="hidden" name="project" value={id} />
              <input type="hidden" name="right" value={right.id} />
              <button className="button secondary">Withdraw permission</button>
            </form>}
          </li>;
        })}</ul>}
    </section>
    <section className="panel">
      <div className="panel-heading"><h2>Derivatives</h2><span className="status">{derivatives.length}</span></div>
      {derivatives.length === 0 ? <p className="empty">No derivative review is recorded.</p>
        : <ul className="enquiry-list">{derivativeRows.map((row) => <li key={String(row.id)}>
          <div className="enquiry-row">
            <div><small>{String(row.review_state)} · metadata {row.metadata_stripped ? 'stripped' : 'present'}</small><strong>{String(row.asset_hash).slice(0, 24)}…</strong></div>
            <div><small>Parent</small><strong>{row.parent_id ? String(row.parent_id).slice(0, 8) : '—'}</strong></div>
            <div><small>Rights version</small><strong>{String(row.rights_version ?? '—')}</strong></div>
            <div><small>Review note</small><strong>{String(row.review_note ?? '—').slice(0, 80)}</strong></div>
          </div>
        </li>)}</ul>}
      <details className="project-source">
        <summary>Prepare a derivative review</summary>
        <form className="stack" action={prepareDerivativeAction}>
          <input type="hidden" name="project" value={id} />
          <div className="form-grid">
            <label>Parent permission<select name="parent" required>
              {rights.map((right) => <option key={right.id} value={right.id}>{right.assetHash.slice(0, 16)}… · {right.purpose} · {right.channel}</option>)}
            </select></label>
            <label>Purpose<input name="purpose" required maxLength={80} placeholder="portfolio" /></label>
            <label>Channel<input name="channel" required maxLength={80} placeholder="website" /></label>
            <label>Visual flags (comma separated)<input name="flags" placeholder="people,paperwork,addresses,reflections" /></label>
          </div>
          <label>Crop<input name="crop" maxLength={300} /></label>
          <label>Caption<textarea name="caption" rows={2} maxLength={1000} /></label>
          <div className="form-grid">
            <label>Attribution<input name="attribution" maxLength={300} /></label>
            <label>Location disclosure<input name="location_disclosure" maxLength={120} /></label>
          </div>
          {owner && <label className="checkbox"><input type="checkbox" name="approved" value="yes" /> John approves this exact crop, caption, attribution and disclosure</label>}
          <button className="button secondary">Save derivative review</button>
        </form>
      </details>
    </section>
    {owner && <section className="panel">
      <details className="project-source" open={rights.length === 0}>
        <summary>Record an asset permission</summary>
        <form className="stack" action={saveAssetRight}>
          <input type="hidden" name="project" value={id} />
          <div className="form-grid">
            <label>Asset hash<input name="asset_hash" required maxLength={128} /></label>
            <label>Purpose<input name="purpose" required maxLength={80} placeholder="portfolio" /></label>
            <label>Channel<input name="channel" required maxLength={80} placeholder="website" /></label>
            <label>Version<input name="version" type="number" min={1} defaultValue={1} /></label>
            <label>Allowed from<input name="allowed_from" type="date" required defaultValue={londonToday()} /></label>
            <label>Allowed until<input name="allowed_until" type="date" required /></label>
            <label>Grantor reference<input name="grantor_ref" maxLength={200} placeholder="client or photographer" /></label>
            <label>Licence reference<input name="licence_ref" maxLength={200} /></label>
          </div>
          <label>Evidence reference<input name="evidence_ref" required maxLength={300} placeholder="signed permission or licence record" /></label>
          <button className="button">Save permission</button>
        </form>
      </details>
    </section>}
    <Link className="text-link" href={`/projects/${id}`}>Back to project</Link>
  </Shell>;
}
