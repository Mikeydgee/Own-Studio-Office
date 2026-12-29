'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { ArrowLeft, ArrowRight, Building2, Mail, Phone } from 'lucide-react';
import { projectTypes } from '../../lib/project';
import type { Enquiry } from '../../lib/studio';
import { createProject, type NewProjectState } from './actions';

const notices: Record<string, string> = {
  source: 'The source enquiry could not be opened. Check the reference or start the project without a link.',
  invalid: 'Check the fields and lengths before continuing.'
};

function initialTypeFor(enquiry?: Enquiry | null) {
  const type = (enquiry?.enquiry_type ?? '').toLowerCase();
  return /e[- _]?design/.test(type) ? 'eDesign'
    : /commercial|retail|hospitality|workplace/.test(type) ? 'Commercial'
    : /residential|home/.test(type) ? 'Residential' : '';
}

function initialTitle(enquiry?: Enquiry | null) {
  if (!enquiry) return '';
  const name = (enquiry.contact_name ?? '').trim();
  const type = (enquiry.enquiry_type ?? 'Project').trim();
  return `${name ? `${name} — ` : ''}${type}`.slice(0, 160);
}

export function NewProjectForm({ enquiry, model, notice }: { enquiry?: Enquiry | null; model: boolean; notice?: string }) {
  const [state, action, pending] = useActionState(createProject, {} as NewProjectState);
  const entered = state.values;
  const message = notice && Object.hasOwn(notices, notice) ? notices[notice] : null;
  const type = entered?.project_type ?? initialTypeFor(enquiry);
  const supervisor = model && (entered ? entered.ask_supervisor : true);
  const received = enquiry?.received_at
    ? new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'Europe/London' }).format(new Date(enquiry.received_at))
    : null;
  return <>
    <header className="page-heading">
      <div>
        <Link className="text-link project-return" href="/projects"><ArrowLeft size={15} aria-hidden /> Projects</Link>
        <h1>New project<span className="period">.</span></h1>
        <p>{enquiry ? `From enquiry ${enquiry.reference}. Review the brief before creating the project.` : 'Start with a project title, type and the brief you want Meredith to review.'}</p>
      </div>
    </header>
    {message && !state.error && <p className="notice" role="alert">{message}</p>}
    {enquiry && <section className="panel" aria-labelledby="source-enquiry-title" style={{ marginBottom: 20 }}>
      <div className="panel-heading">
        <div><p className="eyebrow">Source enquiry</p><h2 id="source-enquiry-title">{enquiry.reference}</h2></div>
        <span className="status">{enquiry.enquiry_type || 'Website enquiry'}</span>
      </div>
      <div className="project-card-body" style={{ display: 'grid', gap: 10 }}>
        <p className="prose"><strong>{enquiry.contact_name || 'Website enquiry'}</strong>{enquiry.company ? ` · ${enquiry.company}` : ''}{received ? ` · Received ${received}` : ''}</p>
        <p className="muted" style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 16px' }}>
          {enquiry.email && <span><Mail size={13} aria-hidden /> {enquiry.email}</span>}
          {enquiry.phone && <span><Phone size={13} aria-hidden /> {enquiry.phone}</span>}
          {enquiry.company && <span><Building2 size={13} aria-hidden /> {enquiry.company}</span>}
        </p>
        {enquiry.brief && <blockquote className="prose" style={{ margin: 0, paddingLeft: 12, borderLeft: '2px solid var(--stone)' }}>{enquiry.brief}</blockquote>}
        <p className="muted">The enquiry stays the source of the original brief. <Link className="text-link" href={`/enquiries?enquiry=${encodeURIComponent(enquiry.id)}`}>Open the enquiry <ArrowRight size={12} aria-hidden /></Link></p>
      </div>
    </section>}
    <section className="panel work-form">
      <div className="panel-heading"><div><p className="eyebrow">Project brief</p><h2>Create the project</h2></div></div>
      <form className="stack" action={action} style={{ padding: '0 22px 22px', display: 'grid', gap: 14 }}>
        {enquiry && <input type="hidden" name="enquiry" value={enquiry.id} />}
        <label>Project title<input name="title" required maxLength={160} defaultValue={entered?.title ?? initialTitle(enquiry)} placeholder="For example, Garden room and kitchen refresh" /></label>
        <div className="form-grid">
          <label>Project type<select name="project_type" required defaultValue={type} key={type}>
            <option value="" disabled>Choose a project type</option>
            {projectTypes.map((item) => <option key={item}>{item}</option>)}
          </select></label>
          <label>Client<input name="client_name" maxLength={160} defaultValue={entered?.client_name ?? enquiry?.contact_name ?? ''} /></label>
          <label>Client company<input name="client_company" maxLength={160} defaultValue={entered?.client_company ?? enquiry?.company ?? ''} /></label>
        </div>
        <label>Brief<textarea name="source_brief" maxLength={8000} rows={7} defaultValue={entered?.source_brief ?? enquiry?.brief?.slice(0, 8000) ?? ''}
          placeholder="Add the brief so Meredith can review it and propose evidence-backed facts." /></label>
        {model && <label className="checkbox"><input type="checkbox" name="ask_supervisor" value="yes" defaultChecked={supervisor} /> Ask Meredith to review this brief</label>}
        {state.error && <p className="notice" role="alert">{state.error}</p>}
        <div className="project-buttons">
          <button className="button" disabled={pending}>{pending ? 'Creating…' : 'Create project'}</button>
          <Link className="button secondary" href={enquiry ? `/enquiries?enquiry=${encodeURIComponent(enquiry.id)}` : '/projects'}>Cancel</Link>
        </div>
      </form>
    </section>
  </>;
}
