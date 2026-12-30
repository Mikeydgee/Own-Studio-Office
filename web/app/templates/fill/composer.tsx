'use client';

import Link from 'next/link';
import { useActionState, useState } from 'react';
import {
  emailUseCases, hasInvalidMergeToken, mergeFieldLabel, mergeFields, suggestedMergeFields, templatePreviewParts
} from '../../../lib/email-template';
import {
  fillCopy, missingFields, projectValues, protectedField, sharedRegion, type DocumentLayout, type ProjectContext
} from '../../../lib/template-fields';
import { createTemplate } from '../actions';
import { issueTemplateDocument, type IssueState } from '../document-actions';
import styles from '../templates.module.css';

function PreviewText({ text, values }: { text: string; values: Record<string, string> }) {
  return <>{templatePreviewParts(text, values).map((part, index) => part.missing
    ? <mark key={index} className={styles.missingToken} title={`Missing ${mergeFieldLabel(part.token ?? '')}`}>{part.text}</mark>
    : <span key={index}>{part.text}</span>)}</>;
}

interface Props {
  templateKey: string;
  title: string;
  subject: string;
  body: string;
  today: string;
  security: boolean;
  projects: ProjectContext[];
  layout: DocumentLayout | null;
}

export function Composer({ templateKey, title, subject, body, today, projects, security, layout }: Props) {
  const [projectId, setProjectId] = useState('');
  const [topic, setTopic] = useState(subject);
  const [copy, setCopy] = useState(body);
  const [regions, setRegions] = useState<Record<string, string>>({});
  const defaults = { today };
  const [values, setValues] = useState<Record<string, string>>(defaults);
  const [copyNotice, setCopyNotice] = useState('');
  const [issueState, issueForm, issuing] = useActionState<IssueState, FormData>(
    issueTemplateDocument, { error: '' });
  const fields = Object.values(layout?.fields ?? {});
  const parts = [topic, copy, ...Object.values(regions)];
  const emailTokens = mergeFields(topic, copy);
  const linked = fields.map(({ id }) => sharedRegion(id, emailTokens)).filter((key) => key !== null);
  const tokens = Array.from(new Set([...mergeFields(...parts), ...linked])).sort();
  const managed = (key: string) => protectedField.test(key) || (security && ['code', 'action_url'].includes(key));
  const blocked = tokens.some(managed);
  const invalid = parts.some(hasInvalidMergeToken);
  const missing = missingFields(parts, values).filter((key) => !managed(key));
  const rendered = fillCopy(copy, values);
  const heading = fillCopy(topic, values);
  function regionValue(id: string) {
    if (Object.hasOwn(regions, id)) return regions[id];
    const key = sharedRegion(id, emailTokens);
    return key && Object.hasOwn(values, key) ? values[key] : '';
  }
  const documentValues = Object.fromEntries(fields.map(({ id }) => [id, fillCopy(regionValue(id), values)]));
  const useCase = templateKey === 'quotation' ? 'quote' : templateKey.includes('appointment') ? 'consultation' : 'general';

  function chooseProject(id: string) {
    if ((projectId || Object.keys(regions).length || JSON.stringify(values) !== JSON.stringify(defaults)) && !window.confirm('Clear the previous field values and PDF entries for this project change? The email wording will stay.')) return;
    setRegions({});
    const project = projects.find((item) => item.id === id);
    setProjectId(id);
    setValues({ ...defaults, ...projectValues(project) });
  }

  return <>
    <Link href="/templates" className="text-link">Back to templates</Link>
    <header className="page-heading">
      <div><p className="eyebrow">Template studio</p><h1>{title}<span className="period" aria-hidden="true" /></h1>
        <p>Type directly or use a field like <code>{'{{contract_terms}}'}</code> anywhere. Matching fields share one value.</p>
        <a className="text-link" href="#shared-values">Go to shared values</a>
      </div>
    </header>
    <div className="composer-grid">
      <div className="stack">
        <section className="panel stack">
          <h2>Email template</h2>
          <a className="text-link" href={`/templates/library?key=${templateKey}`} target="_blank" rel="noreferrer">View branded placeholders</a>
          <label>Subject<input value={topic} maxLength={160} onChange={(e) => setTopic(e.target.value)} /></label>
          <label>Message<textarea value={copy} rows={12} maxLength={10000} onChange={(e) => setCopy(e.target.value)} /></label>
          <details><summary>Suggested fields</summary><p className="prose">{suggestedMergeFields.map((key) => '{{' + key + '}}').join(' ')}</p></details>
          {security && <p className="notice">Account messages are for review. The authentication provider supplies one-time codes and reset links. Keep passwords out of templates.</p>}
          {layout && <p className="muted">The studio fills the master PDF on the server, files the exact copy and emails that copy to the client.</p>}
          {!security && !blocked && <details><summary>Save reusable email for review</summary>
            <form action={createTemplate} className="stack">
              <input type="hidden" name="subject" value={topic} />
              <input type="hidden" name="body" value={copy} />
              <input type="hidden" name="change_note" value={`Adapted from Own. ${title}`} />
              <label>Template name<input name="name" defaultValue={title} maxLength={120} required /></label>
              <label>Use case<select name="use_case" defaultValue={useCase}>
                {Object.entries(emailUseCases).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select></label>
              <p>Only the subject and message above are saved, including any text typed directly into them. Field values stay in this tab.</p>
              {emailTokens.length > 20 && <p>Reusable emails can contain up to 20 different fields.</p>}
              <button className="button secondary" disabled={invalid || emailTokens.length > 20 || !topic.trim() || !copy.trim()}>Submit for review</button>
            </form>
          </details>}
        </section>
        {layout && <section className="panel stack">
          <h2>PDF fields</h2>
          <a className="text-link" href={`/templates/library?key=${templateKey}&format=pdf`} target="_blank" rel="noreferrer">View blank layout</a>
          <p>Leave unused regions blank. Enter amounts and totals as they should appear.</p>
          {fields.map(({ id, label, box, size }) => {
            const shared = sharedRegion(id, emailTokens);
            return <div key={id}><label>{label}
            <textarea rows={Math.min(6, Math.max(1, Math.floor(box[3] / size / 1.32)))} value={regionValue(id)}
              placeholder={'{{' + id + '}}'} onChange={(e) => setRegions({ ...regions, [id]: e.target.value })} />
            {shared && !Object.hasOwn(regions, id) && <span className="muted">Linked to {mergeFieldLabel(shared)}</span>}
            {regions[id]?.includes('{{') && <span className="muted prose">{documentValues[id]}</span>}
            </label>
            {shared && Object.hasOwn(regions, id) && <button type="button" className="quiet text-link" onClick={() => {
              const next = { ...regions };
              delete next[id];
              setRegions(next);
            }}>Use shared {mergeFieldLabel(shared).toLowerCase()}</button>}
            </div>;
          })}
          <form action={issueForm} className="stack">
            <input type="hidden" name="key" value={templateKey} />
            <input type="hidden" name="project" value={projectId} />
            <input type="hidden" name="subject" value={heading} />
            <input type="hidden" name="body" value={rendered} />
            <input type="hidden" name="values" value={JSON.stringify(documentValues)} />
            <label>Client email<input name="recipient" type="email" required maxLength={254} autoComplete="email" /></label>
            {layout.image && <label>16:9 concept image<input type="file" name="visual" accept="image/jpeg,image/png" required /></label>}
            <label className="checkbox"><input type="checkbox" name="confirmed" value="yes" required /> I have checked the PDF values and the email.</label>
            {!projectId && <p className="notice">Choose a project under shared values. The filed document needs a project.</p>}
            {issueState.error && <p className="notice" role="alert">{issueState.error}</p>}
            <button className="button" disabled={issuing || !projectId || blocked || invalid || !heading.trim() || !rendered.trim()
              || heading.includes('{{') || rendered.includes('{{') || Object.values(documentValues).some((v) => v.includes('{{'))}>
              {issuing ? 'Filing and sending…' : 'File and send PDF'}
            </button>
            <p className="muted">The client gets the email with this PDF attached. The same copy stays in the project register.</p>
          </form>
        </section>}
      </div>
      <div className="stack">
        <section id="shared-values" className="panel stack">
          <h2>Shared values</h2>
          {projects.length > 0 && <label>Start with project details<select value={projectId} onChange={(e) => chooseProject(e.target.value)}>
            <option value="">Enter manually</option>
            {projects.map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}
          </select></label>}
          {tokens.map((key) => <label key={key}>{mergeFieldLabel(key)}
            {managed(key) ? <span className="muted">Managed by authentication</span> :
              <textarea rows={/terms|details|wording|contract|address|notes/.test(key) ? 3 : 1}
                placeholder={'{{' + key + '}}'} value={Object.hasOwn(values, key) ? values[key] : ''}
                onChange={(e) => setValues({ ...values, [key]: e.target.value })} />}
          </label>)}
          {invalid && <p className="notice">Use lowercase field names with underscores, up to 40 characters.</p>}
          {missing.length > 0 && <p role="status">Still to fill — {missing.map(mergeFieldLabel).join(', ')}</p>}
        </section>
        <section className="panel stack">
          <h2>Email preview</h2>
          <p className="eyebrow">Exact message</p>
          <strong><PreviewText text={topic} values={values} /></strong>
          <p className="prose"><PreviewText text={copy} values={values} /></p>
          {missing.length > 0 && <p className="muted" role="status">Missing fields stay highlighted as placeholders until filled.</p>}
          {!security && !blocked && <button className="button secondary" disabled={invalid || !rendered.trim() || rendered.includes('{{') || heading.includes('{{')}
            onClick={async () => {
              try { await navigator.clipboard.writeText(rendered); setCopyNotice('Message copied.'); }
              catch { setCopyNotice('Select the preview text to copy it manually.'); }
            }}>Copy message</button>}
          <p role="status">{copyNotice}</p>
        </section>
      </div>
    </div>
  </>;
}
