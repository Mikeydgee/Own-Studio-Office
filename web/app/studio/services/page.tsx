import Link from 'next/link';
import { requireMember } from '../../../lib/access';
import { SectionTabs } from '../../daybook/SectionTabs';
import { featureVisible } from '../../../lib/rollout/flags';
import { priceScope, type ServicePolicyRevision } from '../../../lib/rollout/f10-pricing';
import { formatPence, londonToday } from '../../../lib/rollout/shared';
import { Shell } from '../../shell';
import { addRateLine, createServicePolicy } from './actions';

export const dynamic = 'force-dynamic';

const notices: Record<string, { text: string; error?: boolean }> = {
  saved: { text: 'Service policy revision saved.' },
  'rate-saved': { text: 'Rate line saved.' },
  denied: { text: 'Only John can publish a service policy or rate line.', error: true },
  disabled: { text: 'F10 is not enabled for this user.', error: true },
  invalid: { text: 'Check the policy or rate line fields.', error: true },
  conflict: { text: 'That service revision or rate code already exists.', error: true },
  failed: { text: 'The pricing record could not be saved.', error: true }
};

type PolicyRow = Record<string, unknown>;
type RateRow = Record<string, unknown>;

function mapPolicy(row: PolicyRow, rates: RateRow[]): ServicePolicyRevision {
  const rules = row.rules && typeof row.rules === 'object' && !Array.isArray(row.rules)
    ? row.rules as Record<string, unknown> : {};
  const minimumGroups = rules.minimumGroups && typeof rules.minimumGroups === 'object' && !Array.isArray(rules.minimumGroups)
    ? rules.minimumGroups as Record<string, number> : {};
  return {
    id: String(row.id), service: String(row.service), revision: Number(row.revision),
    effectiveFrom: row.effective_from ? String(row.effective_from) : null,
    effectiveTo: row.effective_to ? String(row.effective_to) : null,
    vatBps: Number(row.vat_bps ?? 2000), vatTreatment: String(row.tax_treatment ?? 'standard'),
    minimumFeePence: row.minimum_fee_pence === null || row.minimum_fee_pence === undefined ? null : Number(row.minimum_fee_pence),
    minimumGroups, rules,
    rateLines: rates.filter((rate) => rate.policy_id === row.id).map((rate) => ({
      code: String(rate.code), label: String(rate.label ?? rate.code), unit: rate.unit ? String(rate.unit) : undefined,
      method: String(rate.method) as 'fixed' | 'quantity' | 'minutes',
      pricePence: rate.price_pence === null || rate.price_pence === undefined ? undefined : Number(rate.price_pence),
      hourlyRatePence: rate.hourly_rate_pence === null || rate.hourly_rate_pence === undefined ? undefined : Number(rate.hourly_rate_pence),
      vatBps: rate.vat_bps === null || rate.vat_bps === undefined ? undefined : Number(rate.vat_bps),
      minimumGroup: rate.minimum_group ? String(rate.minimum_group) : null
    })),
    approvedBy: row.approved_by ? String(row.approved_by) : null,
    published: true
  };
}

export default async function StudioServicesPage({ searchParams }: {
  searchParams: Promise<{ notice?: string; policy?: string; code?: string; quantity?: string; unitPricePence?: string; vatBps?: string }>;
}) {
  const { db, owner, uid, aal } = await requireMember();
  const params = await searchParams;
  const actor = { uid, role: owner ? 'owner' : 'staff', owner, enabled: true, aal };
  if (!featureVisible('F10', actor, process.env)) {
    return <Shell active="studio-services" owner={owner}>
      <header className="page-heading"><div><h1>Service catalogue and pricing<span className="period" aria-hidden="true" /></h1>
        <p>F10 is not enabled for this user.</p></div></header>
      <SectionTabs section="studio" active="services" owner={owner} />
    </Shell>;
  }
  const [policiesResult, ratesResult] = await Promise.all([
    db.from('studio_service_policy').select('*').order('service').order('revision', { ascending: false }).limit(50),
    db.from('studio_rate_line').select('*').order('policy_id').order('sort_order').limit(300)
  ]);
  const policies = (policiesResult.data ?? []) as PolicyRow[];
  const rates = (ratesResult.data ?? []) as RateRow[];
  const mapped = policies.map((row) => mapPolicy(row, rates));
  const selectedId = params.policy && mapped.some((policy) => policy.id === params.policy)
    ? params.policy : mapped[0]?.id ?? '';
  const selected = mapped.find((policy) => policy.id === selectedId) ?? null;
  const selectedRates = rates.filter((rate) => rate.policy_id === selectedId);
  const code = params.code || (selectedRates[0]?.code ? String(selectedRates[0].code) : 'example');
  const quantity = Number(params.quantity ?? '2');
  const unitPricePence = Number(params.unitPricePence ?? '12500');
  const vatBps = Number(params.vatBps ?? '2000');
  const preview = selected ? priceScope([{
    code, label: 'Preview line', method: 'quantity',
    quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : 2,
    unitPricePence: Number.isSafeInteger(unitPricePence) && unitPricePence >= 0 ? unitPricePence : 12500,
    vatBps: Number.isInteger(vatBps) && vatBps >= 0 && vatBps <= 10000 ? vatBps : 2000
  }], selected, londonToday()) : null;
  const message = params.notice ? notices[params.notice] : undefined;

  return <Shell active="studio-services" owner={owner}>
    <header className="page-heading"><div>
      <p className="eyebrow">Sales and proposals</p>
      <h1>Service catalogue and pricing<span className="period" aria-hidden="true" /></h1>
      <p>Approved service rules and rates in pence. Each line rounds half up; minimums apply before VAT. Historic accepted offers keep their original snapshot.</p>
    </div></header>
    <SectionTabs section="studio" active="services" owner={owner} />
    {message && <p className={message.error ? 'notice' : 'security-notice'} role={message.error ? 'alert' : 'status'}>{message.text}</p>}
    {policiesResult.error || ratesResult.error ? <p role="alert" className="notice">Pricing records are unavailable. Apply the rollout migration and refresh.</p> : null}
    <section className="panel">
      <div className="panel-heading"><h2>Approved policies</h2><span className="status">{policies.length} revisions</span></div>
      {policies.length === 0 ? <p className="empty">No service policy is published yet.</p>
        : <ul className="enquiry-list">{policies.map((row) => {
          const policy = mapPolicy(row, rates);
          return <li key={String(row.id)}>
            <div className="enquiry-row">
              <div><small>{policy.service} · revision {String(policy.revision)}</small><strong>{formatPence(policy.minimumFeePence ?? null)} minimum fee</strong></div>
              <div><small>Effective</small><strong>{String(policy.effectiveFrom ?? '—')} to {String(policy.effectiveTo ?? 'open')}</strong></div>
              <div><small>VAT</small><strong>{String(policy.vatTreatment)} · {String(policy.vatBps)} bps</strong></div>
              <div><small>Rate lines</small><strong>{policy.rateLines?.length ?? 0}</strong></div>
            </div>
            {policy.rateLines && policy.rateLines.length > 0 && <details className="project-source"><summary>Rate lines for {policy.service}</summary>
              <ul className="enquiry-list">{policy.rateLines.map((rate) => <li key={rate.code}>
                <div className="enquiry-row">
                  <div><small>{rate.code}</small><strong>{rate.label}</strong></div>
                  <div><small>Method</small><strong>{rate.method}</strong></div>
                  <div><small>Price</small><strong>{formatPence(rate.method === 'minutes' ? rate.hourlyRatePence ?? null : rate.pricePence ?? null)}{rate.method === 'minutes' ? ' / hour' : ''}</strong></div>
                  <div><small>VAT</small><strong>{rate.vatBps ?? policy.vatBps} bps</strong></div>
                </div>
              </li>)}</ul>
            </details>}
          </li>;
        })}</ul>}
    </section>
    <section className="panel">
      <div className="panel-heading"><h2>Price preview</h2></div>
      <form className="stack" method="get" action="/studio/services">
        <div className="form-grid">
          <label>Policy<select name="policy" defaultValue={selectedId}>
            {mapped.map((policy) => <option key={policy.id} value={policy.id}>{policy.service} · v{String(policy.revision)}</option>)}
          </select></label>
          <label>Code<input name="code" defaultValue={code} /></label>
          <label>Quantity<input name="quantity" type="number" step="0.0001" min="0.0001" defaultValue={String(quantity)} /></label>
          <label>Unit price (pence)<input name="unitPricePence" type="number" min={0} defaultValue={String(unitPricePence)} /></label>
          <label>VAT (bps)<input name="vatBps" type="number" min={0} max={10000} defaultValue={String(vatBps)} /></label>
        </div>
        <button className="button secondary">Calculate preview</button>
      </form>
      {preview && (preview.ok ? <div className="stack">
        <p className="security-notice" role="status">Net {formatPence(preview.netPence)} + VAT {formatPence(preview.vatPence)} = gross {formatPence(preview.grossPence)}.</p>
        <ul className="enquiry-list">{preview.trace.map((line, index) => <li key={`${line.code}-${index}`}>
          <div className="enquiry-row">
            <div><small>{line.code}</small><strong>{line.label}</strong></div>
            <div><small>Net</small><strong>{formatPence(line.netPence)}</strong></div>
            <div><small>VAT</small><strong>{formatPence(line.vatPence)}</strong></div>
            <div><small>Gross</small><strong>{formatPence(line.grossPence)}</strong></div>
          </div>
        </li>)}</ul>
      </div> : <p role="alert" className="notice">Blocked: {preview.blocked.join(', ')}</p>)}
    </section>
    {owner && <>
      <section className="panel">
        <details className="project-source" open={policies.length === 0}>
          <summary>Publish a service policy revision</summary>
          <form className="stack" action={createServicePolicy}>
            <div className="form-grid">
              <label>Service<input name="service" required maxLength={80} placeholder="Kitchen design" /></label>
              <label>Revision<input name="revision" type="number" min={1} required defaultValue={1} /></label>
              <label>Effective from<input name="effective_from" type="date" required defaultValue={londonToday()} /></label>
              <label>Effective to<input name="effective_to" type="date" /></label>
              <label>VAT (bps)<input name="vat_bps" type="number" min={0} max={10000} defaultValue={2000} /></label>
              <label>Tax treatment<select name="tax_treatment" defaultValue="standard">
                <option value="standard">Standard</option><option value="exempt">Exempt</option><option value="zero">Zero</option><option value="unknown">Unknown</option>
              </select></label>
              <label>Minimum fee (pence)<input name="minimum_fee_pence" type="number" min={0} /></label>
              <label>Minimum groups (comma separated)<input name="minimum_groups" placeholder="design" /></label>
            </div>
            <button className="button">Publish policy revision</button>
          </form>
        </details>
      </section>
      <section className="panel">
        <details className="project-source">
          <summary>Add a rate line</summary>
          <form className="stack" action={addRateLine}>
            <div className="form-grid">
              <label>Policy<select name="policy_id" required>
                {mapped.map((policy) => <option key={policy.id} value={policy.id}>{policy.service} · v{String(policy.revision)}</option>)}
              </select></label>
              <label>Code<input name="code" required maxLength={80} placeholder="design-hour" /></label>
              <label>Label<input name="label" required maxLength={160} placeholder="Design time" /></label>
              <label>Unit<input name="unit" maxLength={40} placeholder="hour" /></label>
              <label>Method<select name="method" defaultValue="minutes">
                <option value="fixed">Fixed</option><option value="quantity">Quantity × unit</option><option value="minutes">Minutes × hourly</option>
              </select></label>
              <label>Price (pence)<input name="price_pence" type="number" min={0} /></label>
              <label>Hourly rate (pence)<input name="hourly_rate_pence" type="number" min={0} /></label>
              <label>VAT (bps)<input name="vat_bps" type="number" min={0} max={10000} /></label>
              <label>Minimum group<input name="minimum_group" maxLength={80} /></label>
              <label>Sort order<input name="sort_order" type="number" defaultValue={0} /></label>
            </div>
            <button className="button secondary">Save rate line</button>
          </form>
        </details>
      </section>
    </>}
    <Link className="text-link" href="/finance">Back to finance</Link>
  </Shell>;
}
