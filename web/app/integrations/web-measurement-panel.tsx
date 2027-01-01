import Link from 'next/link';
import { funnelFigures, type MeasurementSummary, type VitalSummary } from '../../lib/web-measurement';

const VITAL_LABELS: Record<string, string> = {
  web_vital_lcp: 'Largest Contentful Paint',
  web_vital_inp: 'Interaction to Next Paint',
  web_vital_cls: 'Cumulative Layout Shift'
};

function VitalRow({ vital }: { vital: VitalSummary }) {
  const label = VITAL_LABELS[vital.event] ?? vital.event;
  return <li>
    <div>
      <strong>{label}</strong>
      <small>{vital.samples} {vital.samples === 1 ? 'sample' : 'samples'}
        {vital.p75Ms !== null ? ` · p75 ${vital.p75Ms.toLocaleString('en-GB')} ms` : ' · bucketed only'}
      </small>
      <small className="muted">Good {vital.good} · Needs work {vital.ok} · Poor {vital.poor}</small>
    </div>
    <span className="status" data-status={vital.poor > 0 ? 'attention' : vital.ok > 0 ? 'queued' : 'done'}>
      {vital.poor > 0 ? 'Some poor' : vital.ok > 0 ? 'Mixed' : 'All good'}
    </span>
  </li>;
}

/**
 * Owner-only panel: 28-day public funnel and bucketed Core Web Vitals from
 * studio_web_events. Shows unavailable on RPC error and a clear empty state.
 */
export function WebMeasurementPanel({ summary, unavailable, days = 28 }: {
  summary: MeasurementSummary | null; unavailable: boolean; days?: number;
}) {
  const figures = summary ? funnelFigures(summary) : null;
  const empty = Boolean(summary && summary.total === 0);
  return <article className="panel integration ix-card" id="card-measurement" aria-labelledby="card-measurement-title">
    <div className="integration-head">
      <span className="status" data-status={unavailable || !summary ? 'failed' : empty ? 'attention' : 'done'}>
        {unavailable || !summary ? 'Unavailable' : empty ? 'No data yet' : 'Collecting'}
      </span>
    </div>
    <h2 id="card-measurement-title">Public web measurement</h2>
    <p>First-party counts for <Link className="text-link" href="/book">/book</Link>, <Link className="text-link" href="/answers">/answers</Link> and <Link className="text-link" href="/privacy">/privacy</Link> over the last {days} days. No cookies, IPs, paths, query strings or personal data are stored. See <code>docs/measurement.md</code> for definitions.</p>
    {unavailable || !summary ? <p role="alert" className="notice">Web measurement is unavailable. The summary function could not be read; refresh to try again.</p>
      : empty ? <p className="muted">No web measurement events recorded yet. Page views, booking requests and Core Web Vitals will appear here when visitors use the public pages.</p>
        : <>
          <dl className="project-facts">
            <div><dt>Page views</dt><dd>{figures!.pageViews.toLocaleString('en-GB')}</dd></div>
            <div><dt>Booking form starts</dt><dd>{figures!.formStarts.toLocaleString('en-GB')}</dd></div>
            <div><dt>Booking requests received</dt><dd>{figures!.successes.toLocaleString('en-GB')}</dd></div>
            <div><dt>Request errors</dt><dd>{figures!.errors.toLocaleString('en-GB')}</dd></div>
            <div><dt>Conversion (received ÷ views)</dt><dd>{figures!.conversionPercent === null ? 'Not enough data yet' : `${figures!.conversionPercent}%`}</dd></div>
            <div><dt>Linkage failures</dt><dd>{figures!.linkageFailures.toLocaleString('en-GB')}</dd></div>
          </dl>
          {summary.vitals.length > 0
            ? <ul className="quote-document-list">{summary.vitals.map((vital) => <VitalRow key={vital.event} vital={vital} />)}</ul>
            : <p className="muted">No Core Web Vitals samples yet. They arrive when a visitor leaves or hides a public page.</p>}
          {figures!.errors > 0 && <p className="muted">Some booking requests were rejected (for example a taken slot or invalid detail). Rejected requests are counted without any personal data.</p>}
        </>}
    <p className="ix-links"><Link className="text-link" href="/book">Open the booking page</Link> <Link className="text-link" href="/answers">Open public answers</Link></p>
  </article>;
}
