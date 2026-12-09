import Link from 'next/link';
import { ArrowRight, Plus } from 'lucide-react';
import { enquiryLane, ukDate, type Enquiry, type EnquirySummary } from '../../lib/studio';

const accountLabels = {
  matched: 'Matching account',
  unmatched: 'No matching account',
  unavailable: 'Email unavailable',
  ambiguous: 'Multiple matching profiles'
};

function EnquiryDetail({ enquiry, preview }: { enquiry: Enquiry; preview?: boolean }) {
  const lane = enquiryLane(enquiry.enquiry_type);
  const params = new URLSearchParams({ new: '1', reference: enquiry.reference, lane, assignee: 'pam' });
  return <section className="review panel" id="enquiry-detail" aria-labelledby="enquiry-title">
    <div className="panel-heading">
      <div><p className="eyebrow">{enquiry.reference}{enquiry.status && ` · ${enquiry.status}`}</p><h2 id="enquiry-title">{enquiry.contact_name || 'Website enquiry'}</h2></div>
      {!preview && <div className="project-buttons">
        <Link href={`/projects/new?enquiry=${encodeURIComponent(enquiry.id)}`} className="button"><Plus size={15} aria-hidden /> New project</Link>
        <Link href={`/?${params}#new-task`} className="button secondary">New task</Link>
      </div>}
    </div>
    <div className="review-columns">
      <div>
        <h3>Contact</h3>
        <dl className="enquiry-contact">
          <div><dt>Email</dt><dd>{enquiry.email || '—'}</dd></div>
          <div><dt>Phone</dt><dd>{enquiry.phone || '—'}</dd></div>
          <div><dt>Business</dt><dd>{enquiry.company || '—'}</dd></div>
          <div><dt>Own. account</dt><dd>{accountLabels[enquiry.account_match]}{enquiry.account_status && ` · ${enquiry.account_status}`}</dd></div>
        </dl>
      </div>
      <div><h3>Enquiry brief</h3><p className="prose">{enquiry.brief || 'No brief was supplied with this enquiry.'}</p></div>
    </div>
  </section>;
}

export function Enquiries({ rows, selected, configured, unavailable, requested, preview }: {
  rows: EnquirySummary[]; selected?: Enquiry | null; configured: boolean; unavailable?: boolean; requested?: boolean; preview?: boolean;
}) {
  const root = preview ? '/preview?view=enquiries&' : '/enquiries?';
  return <>
    <header className="page-heading"><div><p className="eyebrow">Own. Interior Design</p>
      <h1>Enquiries<span className="period">.</span></h1><p>Website submissions, contact details and studio briefs.</p></div>
    </header>
    {selected && <EnquiryDetail enquiry={selected} preview={preview} />}
    {requested && !selected && !unavailable && configured && <p className="notice">This enquiry is unavailable.</p>}
    <section className="panel" aria-labelledby="enquiries-title">
      <div className="panel-heading"><div><p className="eyebrow">Read-only feed</p><h2 id="enquiries-title">Website enquiries</h2></div></div>
      {!configured ? <p className="empty">Connect the Own. enquiry feed in Integrations.</p>
        : unavailable ? <p className="empty" role="alert">The enquiry feed is unavailable. Check connection settings.</p>
        : rows.length ? <ul className="enquiry-list">{rows.map((enquiry) =>
          <li key={enquiry.id}>
            <Link href={`${root}enquiry=${encodeURIComponent(enquiry.id)}#enquiry-detail`} className="enquiry-row" prefetch={false}>
              <div><small>{enquiry.reference}</small><strong>{enquiry.contact_name || 'Website enquiry'}</strong></div>
              <div><small>Type</small><strong>{enquiry.enquiry_type || '—'}</strong></div>
              <div><small>Received</small><strong>{enquiry.received_at ? ukDate.format(new Date(enquiry.received_at)) : '—'}</strong></div>
              <span className="text-link">View enquiry <ArrowRight size={15} aria-hidden /></span>
            </Link>
          </li>)}</ul> : <p className="empty">There are no website enquiries in the feed.</p>}
    </section>
  </>;
}
