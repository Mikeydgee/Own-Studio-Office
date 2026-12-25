import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireMember } from '../../../../lib/access';
import { searchKindSingular } from '../../../../lib/search';
import { isRecordTargetKind, visibleSearchKinds } from '../../../../lib/search-target';
import { Shell } from '../../../shell';

export const dynamic = 'force-dynamic';

const idPattern = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const longDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'Europe/London' });
const date = (value: string | null) => {
  if (!value) return null;
  const instant = new Date(value.length === 10 ? `${value}T12:00:00Z` : value);
  return Number.isFinite(instant.getTime()) ? longDate.format(instant) : null;
};
const statusText = (value: string) => value.replaceAll('_', ' ');

type RecordSummary = {
  title: string; body?: string | null; meta?: string | null; href: string; label: string; download?: string;
};

export default async function DeskRecord({ params, searchParams }: {
  params: Promise<{ kind: string; id: string }>;
  searchParams: Promise<{ revision?: string }>;
}) {
  const { db, owner } = await requireMember();
  const [{ kind, id }, { revision }] = await Promise.all([params, searchParams]);
  if (!isRecordTargetKind(kind) || !visibleSearchKinds(owner).includes(kind) || !idPattern.test(id)) notFound();
  if (revision !== undefined && (typeof revision !== 'string' || !/^[1-9]\d{0,8}$/.test(revision)
    || !['document', 'template'].includes(kind))) notFound();
  const rev = revision === undefined ? undefined : Number(revision);
  let record: RecordSummary | null = null;
  let failed = false;

  if (kind === 'question') {
    const { data, error } = await db.from('studio_questions')
      .select('question,answer,status,created_at').eq('id', id).maybeSingle();
    failed = Boolean(error);
    if (data) record = { title: data.question, body: data.answer, meta: date(data.created_at), label: 'Open Questions',
      href: data.status === 'waiting' ? '/questions#waiting' : '/questions#answered' };
  } else if (kind === 'followup') {
    const { data, error } = await db.from('studio_followups')
      .select('customer_name,detail,status,due_on').eq('id', id).maybeSingle();
    failed = Boolean(error);
    if (data) record = { title: data.customer_name, body: data.detail, meta: date(data.due_on) ? `Due ${date(data.due_on)}` : null,
      label: 'Open Follow-ups', href: '/follow-ups' };
  } else if (kind === 'document') {
    const { data, error } = await db.from('studio_documents').select('id,title,version').eq('id', id).maybeSingle();
    failed = Boolean(error);
    if (data) {
      const number = rev ?? data.version;
      const query = db.from('studio_document_revisions').select('revision,body,status,submitted_at').eq('document_id', id);
      const found = number > 0 ? await query.eq('revision', number).maybeSingle()
        : await query.order('revision', { ascending: false }).limit(1).maybeSingle();
      failed = Boolean(found.error);
      if (found.data) record = { title: data.title, body: found.data.body,
        meta: `Revision ${found.data.revision} · ${statusText(found.data.status)}${found.data.revision < data.version ? ' (superseded)' : ''} · ${date(found.data.submitted_at) ?? 'Date unavailable'}`,
        label: 'Open Knowledge', href: '/knowledge' };
    }
  } else if (kind === 'template') {
    const { data, error } = await db.from('studio_email_templates').select('id,name,version').eq('id', id).maybeSingle();
    failed = Boolean(error);
    if (data) {
      const number = rev ?? data.version;
      const query = db.from('studio_email_template_revisions')
        .select('revision,subject,body,status,submitted_at').eq('template_id', id);
      const found = number > 0 ? await query.eq('revision', number).maybeSingle()
        : await query.order('revision', { ascending: false }).limit(1).maybeSingle();
      failed = Boolean(found.error);
      if (found.data) record = { title: data.name, body: `${found.data.subject}\n\n${found.data.body}`,
        meta: `Version ${found.data.revision} · ${statusText(found.data.status)}${found.data.revision < data.version ? ' (superseded)' : ''} · ${date(found.data.submitted_at) ?? 'Date unavailable'}`,
        label: 'Open Templates', href: '/templates' };
    }
  } else if (kind === 'quote') {
    const { data, error } = await db.from('studio_quote_documents')
      .select('enquiry_id,version,status,sent_on,valid_until').eq('id', id).maybeSingle();
    failed = Boolean(error);
    if (data) record = { title: `Quote version ${data.version}`, meta: statusText(data.status),
      body: `Valid until ${date(data.valid_until) ?? 'date not entered'}`,
      label: 'Open enquiry', href: `/enquiries?${new URLSearchParams({ enquiry: data.enquiry_id })}#quote-documents`,
      download: `/api/quotes/${id}` };
  } else if (kind === 'note') {
    let query = db.from('studio_notes').select('body,project_id,created_at').eq('id', id);
    if (!owner) query = query.not('project_id', 'is', null);
    const { data, error } = await query.maybeSingle();
    failed = Boolean(error);
    if (data) record = { title: 'Studio note', body: data.body, meta: date(data.created_at),
      label: data.project_id ? 'Open project' : 'Back to search', href: data.project_id ? `/projects/${data.project_id}#notes` : '/search' };
  } else if (kind === 'lead') {
    const { data, error } = await db.from('studio_opportunities')
      .select('name,stage,next_step,updated_at').eq('id', id).maybeSingle();
    failed = Boolean(error);
    if (data) record = { title: data.name, body: data.next_step, meta: `${statusText(data.stage)} · ${date(data.updated_at) ?? 'Date unavailable'}`,
      label: 'Open Growth', href: '/growth#pipeline' };
  }

  if (!record && !failed) notFound();
  return <Shell active="search" owner={owner}>
    {record ? <>
      <header className="page-heading"><div><p>{searchKindSingular[kind]}</p><h1>{record.title}<span className="period" aria-hidden="true" /></h1></div></header>
      <section className="panel project-card-body" aria-label="Record details">
        {record.meta && <p>{record.meta}</p>}
        {record.body && <pre className="desk-record-body">{record.body}</pre>}
        <div className="project-buttons">
          {record.download && <a className="button secondary" href={record.download}>Download this version</a>}
          <Link className="button secondary" href={record.href}>{record.label}</Link>
        </div>
      </section>
    </> : <p className="notice" role="alert">This record could not be loaded. Refresh to try again.</p>}
  </Shell>;
}
