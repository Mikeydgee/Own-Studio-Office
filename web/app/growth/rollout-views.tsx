import Link from 'next/link';
import type { PrepareCampaignResult } from '../../lib/rollout/f27-campaigns';
import type { AttributeCohortResult } from '../../lib/rollout/f28-attribution';
import { formatPence } from '../../lib/rollout/shared';
import {
  addCampaignCost, addCampaignTouch, approveContentVariant, createAttributionCode,
  prepareContentPack, publishContentVariant, withdrawContentVariant
} from './rollout-actions';
import { deleteProjectEvidence, saveProjectEvidence, setProjectEvidenceApproval } from './actions';
import { ConfirmSubmit } from '../confirm-submit';

const notices: Record<string, string> = {
  'pack-created': 'Content pack drafts saved.',
  'variant-approved': 'Variant approved for this exact content version.',
  'variant-published': 'Publication receipt recorded.',
  'variant-withdrawn': 'Variant withdrawn.',
  'touch-saved': 'Attribution touch saved.',
  'cost-saved': 'Campaign cost saved.',
  'evidence-saved': 'Evidence saved.',
  'evidence-deleted': 'Evidence deleted.',
  'evidence-invalid': 'Check the evidence fields and try again.',
  invalid: 'Check the values and try again.',
  blocked: 'The project is not eligible or the pack could not be prepared.',
  denied: 'Only the owner can perform that action.',
  failed: 'The change could not be saved. Try again.'
};

function Notice({ notice }: { notice?: string }) {
  if (!notice || !notices[notice]) return null;
  return <p className="notice" role={notice === 'invalid' || notice === 'denied' || notice === 'failed' || notice === 'blocked' ? 'alert' : 'status'}>{notices[notice]}</p>;
}

function GrowthTabs({ active }: { active: string }) {
  return <nav className="project-buttons" aria-label="Growth rollout views">
    <Link className="text-link" href="/growth?view=content" aria-current={active === 'content' ? 'page' : undefined}>Marketing content</Link>
    <Link className="text-link" href="/growth?view=results" aria-current={active === 'results' ? 'page' : undefined}>Attribution results</Link>
    <Link className="text-link" href="/growth">Growth overview</Link>
  </nav>;
}

export function ContentView({ projects, selectedProject, preview, packs, variants, rightsVersion, channels, checklist = [], evidence = [], notice, owner, unavailable = false, incomplete = false }: {
  projects: any[];
  selectedProject: any;
  preview: PrepareCampaignResult | null;
  packs: any[];
  variants: any[];
  rightsVersion: string;
  channels: string[];
  checklist?: Array<{ key: string; label: string; ok: boolean }>;
  evidence?: any[];
  notice?: string;
  owner: boolean;
  unavailable?: boolean;
  incomplete?: boolean;
}) {
  return <>
    <header className="page-heading">
      <div><p className="eyebrow">Growth · F27</p><h1>Marketing pack and publishing review<span className="period" aria-hidden="true" /></h1>
        <p>Staff prepare drafts. The owner approves each destination and exact content version before publication.</p></div>
    </header>
    <GrowthTabs active="content" />
    <Notice notice={notice} />
    {unavailable && <p className="notice" role="alert">Content records could not be loaded. Refresh to try again.</p>}
    {!unavailable && incomplete && <p className="notice" role="status">Some content records may be missing because a record limit was reached.</p>}
    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">Project</p><h2>Choose a completed or selected project</h2></div></div>
      <div className="project-buttons">
        {projects.slice(0, 40).map((project) => <Link key={project.id} className="text-link"
          href={`/growth?view=content&project=${project.id}`}>{project.title} · {project.completed_on ? 'completed' : project.status}</Link>)}
        {!projects.length && !unavailable && <p className="muted">No projects are available.</p>}
      </div>
    </section>
    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">Prepare</p><h2>{selectedProject?.title ?? 'No project selected'}</h2></div></div>
      {selectedProject && checklist.length > 0 && <div className="stack">
        <h3>Inputs for this project</h3>
        <ul>
          {checklist.map((item) => <li key={item.key}>{item.ok ? 'Ready' : 'Missing'} · {item.label}</li>)}
        </ul>
      </div>}
      <form className="stack" action={prepareContentPack}>
        <input type="hidden" name="project" value={selectedProject?.id ?? ''} />
        <div className="form-grid">
          <label>Rights version<input name="rights_version" defaultValue={rightsVersion} maxLength={80} /></label>
          <fieldset><legend>Channels</legend>
            {['website', 'instagram', 'pinterest', 'google_business', 'other'].map((channel) => <label key={channel} style={{ display: 'inline-flex', gap: '0.4rem', marginRight: '0.8rem' }}>
              <input type="checkbox" name="channels" value={channel} defaultChecked={channels.includes(channel)} /> {channel}
            </label>)}
          </fieldset>
        </div>
        <button className="button" disabled={!selectedProject}>Prepare content pack</button>
      </form>
      {preview && !preview.ok && <p className="notice" role="alert">Pack blocked: {preview.error ?? 'invalid input'}.</p>}
      {preview?.ok && <>
        <p className="muted">Version {preview.version} · {preview.variants.length} variants · {preview.blocked ? 'blocked issues present' : 'ready for review'}</p>
        {preview.issues.length > 0 && <div className="notice" role="alert">{preview.issues.map((issue, index) => <p key={`${issue.code}:${issue.channel ?? ''}:${index}`}>{issue.message}</p>)}</div>}
        {preview.previews.map((variant) => <details key={variant.id}>
          <summary>{variant.channel} · {variant.title} · {variant.state}{variant.issues.length ? ` · ${variant.issues.length} issue(s)` : ''}</summary>
          <pre style={{ whiteSpace: 'pre-wrap' }}>{variant.body}</pre>
          <p className="muted">Length {variant.length}/{variant.lengthLimit} · publish key {variant.publishKey.slice(0, 12)} · citations {variant.citations.join(', ') || 'none'} · rights expiry {variant.rightsExpiry.join(', ') || '—'}</p>
          {variant.issues.length > 0 && <ul>{variant.issues.map((issue) => <li key={issue.code}>{issue.message}</li>)}</ul>}
        </details>)}
      </>}
    </section>
    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">Saved packs</p><h2>Review and publish</h2></div></div>
      {packs.length === 0 && <p className="muted">{unavailable ? 'Saved content packs could not be loaded.' : 'No content packs saved yet.'}</p>}
      {packs.map((pack) => <div key={pack.id}>
        <h3>{projects.find((project) => project.id === pack.project_id)?.title ?? pack.project_id} · v{pack.version} · {pack.state}</h3>
        <ul>{variants.filter((variant) => variant.pack_id === pack.id).map((variant) => <li key={variant.id}>
          <strong>{variant.channel}</strong> · {variant.state} · key {variant.publish_key?.slice(0, 12)}
          {variant.publication_url && <> · <a href={variant.publication_url} target="_blank" rel="noreferrer">published link</a></>}
          <details><summary>Body</summary><pre style={{ whiteSpace: 'pre-wrap' }}>{variant.body}</pre></details>
          {owner && variant.state !== 'published' && variant.state !== 'withdrawn' && variant.state !== 'blocked' && <form className="project-buttons" action={approveContentVariant}>
            <input type="hidden" name="variant" value={variant.id} />
            <button className="button secondary">Approve exact version</button>
          </form>}
          {owner && variant.state === 'approved' && <form className="project-buttons" action={publishContentVariant}>
            <input type="hidden" name="variant" value={variant.id} />
            <input name="publication_url" placeholder="Published URL (optional)" />
            <button className="button">Record publication</button>
          </form>}
          {owner && variant.state !== 'withdrawn' && <form action={withdrawContentVariant}>
            <input type="hidden" name="variant" value={variant.id} />
            <button className="text-link">Withdraw</button>
          </form>}
        </li>)}</ul>
      </div>)}
    </section>
    <section className="panel" id="evidence">
      <div className="panel-heading"><div><p className="eyebrow">Evidence · GR-05</p><h2>Approved project evidence</h2></div></div>
      <p className="muted">Facts, quotes, awards, outcomes, terms, before/after pairs and visual reviews used by marketing packs. Only approved rows are used. Staff can read them; only the owner can change them.</p>
      {!selectedProject && <p className="muted">Choose a project to see its evidence.</p>}
      {selectedProject && evidence.length === 0 && <p className="muted">{unavailable ? 'Evidence could not be loaded.' : 'No evidence saved for this project yet.'}</p>}
      {selectedProject && evidence.length > 0 && <ul>
        {evidence.map((row) => <li key={row.id}>
          <strong>{row.kind}</strong> · {row.approved ? 'approved' : 'not approved'}
          {row.verified ? ' · verified' : ''}
          {row.evidence_key ? ` · key ${row.evidence_key}` : ''}
          {row.label ? ` · ${row.label}` : ''}
          {row.value ? <> · <span>{String(row.value).slice(0, 240)}</span></> : null}
          {row.source_ref ? <> · source {row.source_ref}</> : null}
          {owner && <form action={setProjectEvidenceApproval} style={{ display: 'inline' }}>
            <input type="hidden" name="evidence" value={row.id} />
            <input type="hidden" name="project" value={selectedProject.id} />
            <input type="hidden" name="approved" value={row.approved ? 'no' : 'yes'} />
            <button className="text-link">{row.approved ? 'Unapprove' : 'Approve'}</button>
          </form>}
          {owner && <form action={deleteProjectEvidence} style={{ display: 'inline' }}>
            <input type="hidden" name="evidence" value={row.id} />
            <input type="hidden" name="project" value={selectedProject.id} />
            <ConfirmSubmit className="text-link" label="Delete" question={`Delete this ${row.kind} evidence row?`} confirmLabel="Delete evidence" />
          </form>}
        </li>)}
      </ul>}
      {owner && selectedProject && <details open={evidence.length === 0}>
        <summary>Add evidence for {selectedProject.title}</summary>
        <form className="stack" action={saveProjectEvidence}>
          <input type="hidden" name="project" value={selectedProject.id} />
          <div className="form-grid">
            <label>Kind<select name="kind" defaultValue="fact">
              {['fact', 'quote', 'award', 'outcome', 'service_term', 'location_term', 'before_after', 'visual_review'].map((kind) => <option key={kind} value={kind}>{kind}</option>)}
            </select></label>
            <label>Evidence key (asset hash for visual review)<input name="evidence_key" maxLength={120} /></label>
            <label>Label<input name="label" maxLength={160} /></label>
            <label>Client label (quotes only)<input name="client_label" maxLength={120} /></label>
            <label>Source reference (required for fact, quote, award, outcome)<input name="source_ref" maxLength={300} /></label>
          </div>
          <label>Value (text for fact, quote, award, outcome, terms)<textarea name="value" rows={3} maxLength={2000} /></label>
          <div className="form-grid">
            <label>Before image hash (before/after)<input name="before_hash" maxLength={120} /></label>
            <label>After image hash (before/after)<input name="after_hash" maxLength={120} /></label>
            <label>Room (before/after, visual review)<input name="room" maxLength={160} /></label>
          </div>
          <div className="project-buttons">
            <label><input type="checkbox" name="viewpoint" value="yes" /> Viewpoint confirmed (same angle)</label>
            <label><input type="checkbox" name="approved" value="yes" defaultChecked /> Approved for marketing</label>
            <label><input type="checkbox" name="verified" value="yes" /> Verified (awards and outcomes)</label>
          </div>
          <button className="button">Save evidence</button>
        </form>
      </details>}
    </section>
  </>;
}

export function ResultsView({ month, result, campaigns, notice, code, unavailable = false, incomplete = false }: {
  month: string;
  result: AttributeCohortResult;
  campaigns: any[];
  notice?: string;
  code?: string;
  unavailable?: boolean;
  incomplete?: boolean;
}) {
  return <>
    <header className="page-heading">
      <div><p className="eyebrow">Growth · F28</p><h1>Campaign and referral attribution<span className="period" aria-hidden="true" /></h1>
        <p>Owner-only monthly enquiry cohort. First touch is unique per enquiry; rankings are suppressed below ten eligible leads.</p></div>
    </header>
    <GrowthTabs active="results" />
    <Notice notice={notice} />
    {unavailable && <p className="notice" role="alert">Attribution records could not be loaded. Refresh to try again.</p>}
    {!unavailable && incomplete && !result.incomplete && <p className="notice" role="status">Some source feeds may be missing records because a record limit was reached.</p>}
    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">Cohort</p><h2>Choose a month</h2></div></div>
      <form method="get" action="/growth" className="project-buttons">
        <input type="hidden" name="view" value="results" />
        <label>Month<input type="month" name="month" defaultValue={month} /></label>
        <button className="button secondary">View cohort</button>
      </form>
      {code && <p className="notice" role="status">Opaque campaign code: <code>{code}</code></p>}
      {!unavailable && !result.ok && <p className="notice" role="alert">Attribution unavailable: {result.error ?? 'invalid input'}.</p>}
      {!unavailable && result.ok && result.totals && <>
        <dl className="growth-figures">
          <div className="growth-figure"><dt>Leads</dt><dd>{result.totals.leads}</dd></div>
          <div className="growth-figure"><dt>Known source</dt><dd>{result.totals.knownSourceProportion === null ? '—' : `${Math.round(result.totals.knownSourceProportion * 100)}%`}</dd></div>
          <div className="growth-figure"><dt>Acquired clients</dt><dd>{result.totals.acquiredClients}</dd></div>
          <div className="growth-figure"><dt>Accepted net fees</dt><dd>{formatPence(result.totals.acceptedNetFeesPence)}</dd></div>
          <div className="growth-figure"><dt>Spend</dt><dd>{formatPence(result.totals.spendPence)}</dd></div>
          <div className="growth-figure"><dt>Cost per acquisition</dt><dd>{formatPence(result.totals.costPerAcquisitionPence)}</dd></div>
        </dl>
        {result.incomplete && <p className="notice notice--quiet" role="status">Some source feeds are incomplete; affected figures are marked unavailable.</p>}
        <div style={{ overflowX: 'auto' }}><table>
          <thead><tr><th>Rank</th><th>Channel</th><th>Leads</th><th>Qualified</th><th>Consultations</th><th>Acquired</th><th>Accepted fees</th><th>Spend</th><th>CPA</th><th>Ranking</th></tr></thead>
          <tbody>{result.channels.map((row) => <tr key={row.channel}>
            <td>{row.rank ?? '—'}</td><td>{row.channel}</td><td>{row.leads}</td>
            <td>{row.qualified}{row.qualifiedProportion === null ? '' : ` (${Math.round(row.qualifiedProportion * 100)}%)`}</td>
            <td>{row.consultations}</td><td>{row.acquiredClients}</td><td>{formatPence(row.acceptedNetFeesPence)}</td>
            <td>{formatPence(row.spendPence)}</td><td>{formatPence(row.costPerAcquisitionPence)}</td>
            <td>{row.rankingVisible ? `Visible (#${row.rank})` : 'Suppressed (<10 leads)'}</td>
          </tr>)}</tbody>
        </table></div>
        {result.unknown && <p className="muted">Unknown source group: {result.unknown.leads} lead(s).</p>}
        {result.corrections.length > 0 && <details><summary>Manual corrections ({result.corrections.length})</summary>
          <ul>{result.corrections.map((correction) => <li key={`${correction.enquiryId}:${correction.observedAt}`}>
            {correction.enquiryId}: {correction.previousSource} → {correction.newSource} · {correction.reason}
          </li>)}</ul>
        </details>}
        {result.experiment && <p className="muted">Suggested experiment: {result.experiment.channel}, {result.experiment.durationDays} days, budget ceiling {formatPence(result.experiment.budgetCeilingPence)}. Owner approval required. {result.experiment.successMeasure}</p>}
      </>}
    </section>
    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">Capture</p><h2>Add a touch or cost</h2></div></div>
      <form className="stack" action={addCampaignTouch}>
        <h3>Attribution touch</h3>
        <div className="form-grid">
          <label>Enquiry ID<input name="enquiry_id" required /></label>
          <label>Channel<input name="channel" required placeholder="referral" /></label>
          <label>Kind<select name="kind" defaultValue="referral"><option value="referral">Referral</option><option value="social">Social</option><option value="search">Search</option><option value="direct">Direct</option><option value="campaign">Campaign</option><option value="event">Event</option><option value="other">Other</option></select></label>
          <label>Basis<select name="basis" defaultValue="voluntary"><option value="voluntary">Voluntary</option><option value="first_touch">First touch</option><option value="assist">Assist</option><option value="manual_correction">Manual correction</option></select></label>
          <label>Source code<input name="source_code" maxLength={80} /></label>
          <label>Campaign<select name="campaign_id" defaultValue=""><option value="">No campaign</option>{campaigns.map((campaign) => <option key={campaign.id} value={campaign.id}>{campaign.name}</option>)}</select></label>
        </div>
        <button className="button secondary">Save touch</button>
      </form>
      <form className="stack" action={addCampaignCost}>
        <h3>Campaign cost</h3>
        <div className="form-grid">
          <label>Month<input name="period" type="month" required defaultValue={month} /></label>
          <label>Campaign<select name="campaign_id" required>{campaigns.map((campaign) => <option key={campaign.id} value={campaign.id}>{campaign.name}</option>)}</select></label>
          <label>Amount (£)<input name="amount" inputMode="decimal" required /></label>
          <label>Evidence reference<input name="evidence_ref" maxLength={200} /></label>
        </div>
        <button className="button secondary">Save cost</button>
      </form>
      <form className="project-buttons" action={createAttributionCode}>
        <label>Opaque code channel<input name="channel" required placeholder="instagram" /></label>
        <button className="button secondary">Create campaign code</button>
      </form>
    </section>
  </>;
}
