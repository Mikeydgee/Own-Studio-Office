import Link from 'next/link';
import { requireMember } from '../../../lib/access';
import { SectionTabs } from '../../daybook/SectionTabs';
import { featureVisible } from '../../../lib/rollout/flags';
import { prepareModelRun, type AiPolicyInput } from '../../../lib/rollout/f02-ai-policy';
import { Shell } from '../../shell';
import { recordAiRun, saveAiPolicy } from './actions';

export const dynamic = 'force-dynamic';

const notices: Record<string, { text: string; error?: boolean }> = {
  saved: { text: 'Policy version saved. Only approved fields can leave the studio.' },
  'run-recorded': { text: 'Run recorded with redacted context. No raw prompt was stored.' },
  'run-blocked': { text: 'Run blocked. The manual template is available and nothing was sent.' },
  replay: { text: 'That exact run was already recorded. No duplicate was created.' },
  denied: { text: 'Only John can change an AI policy.', error: true },
  disabled: { text: 'F02 is not enabled for this user.', error: true },
  invalid: { text: 'Check the policy or preview fields.', error: true },
  conflict: { text: 'That policy version already exists. Use a new version number.', error: true },
  failed: { text: 'The AI policy record could not be saved.', error: true }
};

function mapPolicy(row: Record<string, unknown>): AiPolicyInput {
  return {
    purpose: String(row.purpose ?? ''),
    provider: String(row.provider ?? ''),
    allowedFields: Array.isArray(row.allowed_fields) ? row.allowed_fields as string[] : [],
    permittedActions: Array.isArray(row.permitted_actions) ? row.permitted_actions as string[] : [],
    mode: String(row.mode ?? 'off') as AiPolicyInput['mode'],
    version: Number(row.version ?? 1),
    expiresAt: row.expires_at ? String(row.expires_at) : null,
    retentionDays: row.retention_days === null || row.retention_days === undefined ? null : Number(row.retention_days),
    termsKnown: row.terms_known === true,
    processingRegion: row.processing_region ? String(row.processing_region) : null
  };
}

export default async function StudioAiPage({ searchParams }: {
  searchParams: Promise<{ notice?: string; purpose?: string; subject?: string; version?: string; fields?: string }>;
}) {
  const { db, uid, owner, aal } = await requireMember();
  const params = await searchParams;
  const actor = { uid, role: owner ? 'owner' : 'staff', owner, enabled: true, aal };
  if (!featureVisible('F02', actor, process.env)) {
    return <Shell active="integrations" owner={owner}>
      <header className="page-heading"><div><h1>Private AI processing<span className="period" aria-hidden="true" /></h1>
        <p>F02 is not enabled for this user.</p></div></header>
      <SectionTabs section="studio" active="ai" owner={owner} />
    </Shell>;
  }
  const [policiesResult, runsResult] = await Promise.all([
    owner ? db.from('studio_ai_policy').select('*').order('purpose').order('version', { ascending: false }).limit(50)
      : Promise.resolve({ data: [] as Record<string, unknown>[], error: null }),
    owner ? db.from('studio_ai_run').select('id,purpose,subject_ref,input_revision,policy_version,provider,result_code,token_counts,created_at')
      .order('created_at', { ascending: false }).limit(20)
      : Promise.resolve({ data: [] as Record<string, unknown>[], error: null })
  ]);
  const policies = (policiesResult.data ?? []) as Record<string, unknown>[];
  const runs = (runsResult.data ?? []) as Record<string, unknown>[];
  const message = params.notice ? notices[params.notice] : undefined;

  let preview: ReturnType<typeof prepareModelRun> | null = null;
  let previewError = '';
  if (params.purpose && params.subject && params.version) {
    let fields: Record<string, unknown> = {};
    try {
      const parsed = params.fields ? JSON.parse(params.fields) : {};
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) previewError = 'Fields must be a JSON object.';
      else fields = parsed as Record<string, unknown>;
    } catch {
      previewError = 'Fields must be valid JSON.';
    }
    if (!previewError) {
      const row = policies.find((item) => item.purpose === params.purpose) ?? null;
      preview = prepareModelRun(params.purpose, params.subject, params.version, fields, {
        policy: row ? mapPolicy(row) : null, now: new Date()
      });
    }
  }

  return <Shell active="integrations" owner={owner}>
    <header className="page-heading"><div>
      <p className="eyebrow">Reliability and privacy</p>
      <h1>Private AI processing<span className="period" aria-hidden="true" /></h1>
      <p>Approved purposes, fields and providers. Unknown policy, retention or region blocks the call and keeps manual work available.</p>
    </div></header>
    <SectionTabs section="studio" active="ai" owner={owner} />
    {message && <p className={message.error ? 'notice' : 'security-notice'} role={message.error ? 'alert' : 'status'}>{message.text}</p>}
    {!owner && <section className="panel"><p>AI policy management is owner-only. Staff can use approved workflows, but cannot read or change policy records.</p></section>}
    {owner && <>
      <section className="panel">
        <div className="panel-heading"><h2>Policy versions</h2><span className="status">{policies.length} recorded</span></div>
        {policiesResult.error ? <p role="alert">Policies are unavailable. Apply the rollout migration and refresh.</p>
          : policies.length === 0 ? <p className="empty">No AI policy is approved yet. Every model call is blocked until one is saved.</p>
          : <ul className="enquiry-list">{policies.map((row) => <li key={String(row.id)}>
            <div className="enquiry-row">
              <div><small>{String(row.purpose)} · v{String(row.version)}</small><strong>{String(row.provider)} · {String(row.mode)}</strong></div>
              <div><small>Allowed fields</small><strong>{Array.isArray(row.allowed_fields) && row.allowed_fields.length ? (row.allowed_fields as string[]).join(', ') : 'None'}</strong></div>
              <div><small>Retention / region</small><strong>{row.retention_days ? `${String(row.retention_days)} days` : 'Unknown'} · {row.processing_region ? String(row.processing_region) : 'Unknown'}</strong></div>
              <div><small>Expires</small><strong>{row.expires_at ? new Date(String(row.expires_at)).toLocaleString('en-GB', { timeZone: 'Europe/London' }) : 'No expiry'}</strong></div>
            </div>
          </li>)}</ul>}
      </section>
      <section className="panel">
        <details className="project-source" open={policies.length === 0}>
          <summary>Add an approved policy version</summary>
          <form className="stack" action={saveAiPolicy}>
            <div className="form-grid">
              <label>Purpose<input name="purpose" required maxLength={80} placeholder="followup_writing" /></label>
              <label>Provider<input name="provider" required maxLength={80} placeholder="approved-provider" /></label>
              <label>Version<input name="version" type="number" min={1} required defaultValue={1} /></label>
              <label>Mode<select name="mode" defaultValue="pilot">
                <option value="off">Off</option><option value="shadow">Shadow</option><option value="pilot">Pilot</option><option value="live">Live</option>
              </select></label>
            </div>
            <label>Allowed fields (comma separated)<input name="allowed_fields" required placeholder="customer_name,project_title,next_step" /></label>
            <label>Permitted actions (comma separated)<input name="permitted_actions" placeholder="draft_reply,summarise" /></label>
            <div className="form-grid">
              <label>Retention days<input name="retention_days" type="number" min={1} max={3650} required defaultValue={30} /></label>
              <label>Processing region<input name="processing_region" required maxLength={80} placeholder="UK" /></label>
              <label>Expires at<input name="expires_at" type="datetime-local" /></label>
            </div>
            <label className="checkbox"><input type="checkbox" name="terms_known" value="yes" required /> Processing terms, retention and region are documented and approved</label>
            <button className="button">Save policy version</button>
          </form>
        </details>
      </section>
      <section className="panel">
        <div className="panel-heading"><h2>Redacted context preview</h2></div>
        <form className="stack" method="get" action="/studio/ai">
          <div className="form-grid">
            <label>Purpose<select name="purpose" required defaultValue={params.purpose ?? ''}>
              <option value="">Choose a policy purpose</option>
              {[...new Set(policies.map((row) => String(row.purpose)))].map((purpose) => <option key={purpose} value={purpose}>{purpose}</option>)}
            </select></label>
            <label>Subject reference<input name="subject" required defaultValue={params.subject ?? ''} placeholder="enquiry:123" /></label>
            <label>Input version<input name="version" required defaultValue={params.version ?? '1'} /></label>
          </div>
          <label>Fields to send (JSON object)<textarea name="fields" rows={4} defaultValue={params.fields ?? '{"customer_name":"Jane Example","project_title":"Kitchen","internal_note":"private"}'} /></label>
          <button className="button secondary">Preview approved context</button>
        </form>
        {previewError && <p role="alert" className="notice">{previewError}</p>}
        {preview && <div className="stack">
          <p className={preview.ok ? 'security-notice' : 'notice'} role={preview.ok ? 'status' : 'alert'}>
            {preview.ok ? `Approved context ready for ${preview.purpose}. ${preview.approvedFields.length} field(s), ${Object.keys(preview.tokens).length} token(s).` : `Blocked: ${preview.blockedReasons.join(', ')}`}
          </p>
          {preview.ok && <pre className="code-block">{JSON.stringify(preview.context, null, 2)}</pre>}
          {!preview.ok && <pre className="code-block">{preview.manualTemplate}</pre>}
          <form action={recordAiRun}>
            <input type="hidden" name="purpose" value={params.purpose ?? ''} />
            <input type="hidden" name="subject" value={params.subject ?? ''} />
            <input type="hidden" name="version" value={params.version ?? ''} />
            <input type="hidden" name="fields" value={params.fields ?? '{}'} />
            <button className="button secondary">Record this run (no raw prompt)</button>
          </form>
        </div>}
      </section>
      <section className="panel">
        <div className="panel-heading"><h2>Run log</h2><span className="status">{runs.length} recent</span></div>
        {runs.length === 0 ? <p className="empty">No AI run has been recorded.</p>
          : <ul className="enquiry-list">{runs.map((row) => <li key={String(row.id)}>
            <div className="enquiry-row">
              <div><small>{String(row.purpose)} · {String(row.result_code ?? 'unknown')}</small><strong>{String(row.subject_ref)}</strong></div>
              <div><small>Policy / provider</small><strong>v{String(row.policy_version)} · {String(row.provider)}</strong></div>
              <div><small>Tokens</small><strong>{JSON.stringify(row.token_counts ?? {})}</strong></div>
              <div><small>Recorded</small><strong>{new Date(String(row.created_at)).toLocaleString('en-GB', { timeZone: 'Europe/London' })}</strong></div>
            </div>
          </li>)}</ul>}
      </section>
    </>}
    <Link className="text-link" href="/integrations">Back to integrations</Link>
  </Shell>;
}
