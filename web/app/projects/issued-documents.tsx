import { FileText } from 'lucide-react';
import { issuedStatusLabel } from '../../lib/issued-documents';

export interface IssuedDelivery {
  status: string;
  provider_id: string | null;
  sent_at: string | null;
  failure_reason: string | null;
  recipient: string;
}

export interface IssuedRow {
  id: string;
  number: string;
  template_title: string;
  version: number;
  status: string;
  issued_on: string;
  sent_at: string | null;
  client_name: string;
  client_email: string;
  delivery: IssuedDelivery | null;
}

const day = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London'
});

function dateText(value: string | null) {
  if (!value) return '—';
  const date = new Date(value.length === 10 ? `${value}T12:00:00Z` : value);
  return Number.isFinite(date.getTime()) ? day.format(date) : value;
}

export function IssuedDocuments({ documents, unavailable }: {
  documents: IssuedRow[] | null; unavailable: boolean;
}) {
  return <section className="panel" id="documents" aria-labelledby="documents-title">
    <div className="panel-heading">
      <div><p className="eyebrow">Issued documents</p><h2 id="documents-title">Filed copies</h2></div>
    </div>
    <p className="integration-note">Every filled template is numbered and stored with the exact PDF the client received.</p>
    {unavailable
      ? <p className="notice" role="alert">Issued documents are unavailable. Check the Studio Desk database.</p>
      : !documents?.length
        ? <p className="empty">No document has been filed for this project yet.</p>
        : <div className="stack">
            {documents.map((document) => <article key={document.id} className="stack"
              style={{ borderTop: '1px solid #e8e1d7', paddingTop: 14 }}>
              <div className="panel-heading" style={{ margin: 0 }}>
                <div>
                  <p className="eyebrow">{document.number} · Version {document.version}</p>
                  <h3 style={{ marginBottom: 4 }}>{document.template_title}</h3>
                  <p className="muted" style={{ margin: 0 }}>
                    {document.client_name} · {document.client_email} · Issued {dateText(document.issued_on)}
                  </p>
                </div>
                <a className="button secondary" href={`/api/documents/${document.id}`}>
                  <FileText size={16} aria-hidden /> Open PDF
                </a>
              </div>
              <dl className="proposal-list">
                <div><dt>Document</dt><dd>{issuedStatusLabel(document.status)}
                  {document.sent_at ? ` · ${dateText(document.sent_at)}` : ''}</dd></div>
                <div><dt>Delivery</dt><dd>{document.delivery
                  ? `${issuedStatusLabel(document.delivery.status)} · ${document.delivery.recipient}`
                    + (document.delivery.provider_id ? ` · Message ${document.delivery.provider_id}` : '')
                    + (document.delivery.failure_reason ? ` · ${document.delivery.failure_reason}` : '')
                  : 'No queue row'}</dd></div>
              </dl>
            </article>)}
          </div>}
  </section>;
}
