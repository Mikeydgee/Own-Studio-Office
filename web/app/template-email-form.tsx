'use client';

import { useState } from 'react';
import { emailUseCases, mergeFieldLabel, mergeFields, protectedMergeField, templateFieldReport, type EmailTemplate } from '../lib/email-template';
import { queueTemplateEmail } from './templates/actions';
import { TemplateMessagePreview } from './templates/message-preview';

export function TemplateEmailForm({ task, defaultRecipient, templates }: {
  task: string; defaultRecipient: string; templates: EmailTemplate[];
}) {
  const [templateId, setTemplateId] = useState(templates[0].id);
  const [recipient, setRecipient] = useState(defaultRecipient);
  const [values, setValues] = useState<Record<string, string>>({});
  const template = templates.find((item) => item.id === templateId) ?? templates[0];
  const fields = mergeFields(template.subject, template.body);
  const report = templateFieldReport(template.subject, template.body);
  const readValue = (key: string) => Object.hasOwn(values, key) ? values[key] : '';
  const fillable = fields.filter((key) => !protectedMergeField.test(key));
  const missing = fillable.filter((key) => !readValue(key).trim());
  const blockedProtected = report.protectedFields.length > 0;
  const complete = missing.length === 0 && !blockedProtected;
  const setValue = (key: string, value: string) => setValues((current) => ({ ...current, [key]: value }));
  const filled = Object.fromEntries(fillable.map((key) => [key, readValue(key).trim()]));
  const previewValues = Object.fromEntries(fields.map((key) => [key, readValue(key)]));
  const groups = Object.entries(emailUseCases).map(([useCase, label]) => ({
    useCase, label, items: templates.filter((item) => item.use_case === useCase)
  })).filter((group) => group.items.length > 0);

  return <form action={queueTemplateEmail} className="stack">
    <input type="hidden" name="task" value={task} />
    <input type="hidden" name="template" value={template.id} />
    <input type="hidden" name="values" value={JSON.stringify(filled)} />
    <label>Approved template
      <select value={template.id} aria-describedby="template-send-note"
        onChange={(event) => { setTemplateId(event.target.value); setValues({}); }}>
        {groups.map((group) => <optgroup key={group.useCase} label={group.label}>
          {group.items.map((item) => <option key={item.id} value={item.id}>{item.name} · version {item.version} · {mergeFields(item.subject, item.body).length} fields</option>)}
        </optgroup>)}
      </select>
    </label>
    <p id="template-send-note" className="muted">
      Only approved versions appear here. This will use <strong>{template.name}</strong>, approved version {template.version}.
      Changing the template clears the filled fields. The queue records this template version.
    </p>
    <label>Recipient
      <input name="recipient" type="email" required maxLength={254} value={recipient}
        onChange={(event) => setRecipient(event.target.value)} />
    </label>
    {fields.length === 0 && <p className="muted">This template has no fields. Check the preview, then approve it.</p>}
    {fields.map((key) => protectedMergeField.test(key)
      ? <p key={key} role="alert" className="notice">
        This template uses the sign-in field {mergeFieldLabel(key)} ({'{{'}{key}{'}}'}), which the Desk manages.
        It cannot send from here. Ask the owner to revise the template without it.
      </p>
      : <label key={key}>{mergeFieldLabel(key)}{report.custom.includes(key) ? ' · custom field' : ''}
        <input required maxLength={500} value={readValue(key)} onChange={(event) => setValue(key, event.target.value)} />
      </label>)}
    <TemplateMessagePreview recipient={recipient} subject={template.subject} body={template.body} values={previewValues}
      label={`Exact message preview · ${template.name} · version ${template.version}`}
      note="Nothing is sent until you approve this exact message. Missing fields stay highlighted as placeholders." />
    {report.protectedFields.length === 0 && missing.length > 0 && <p role="status" className="notice">
      Fill every field before approving: {missing.map(mergeFieldLabel).join(', ')}.
    </p>}
    <label className="checkbox"><input key={JSON.stringify([templateId, recipient, filled])} name="confirmed" type="checkbox" value="yes" required />
      I approve this exact message and recipient.</label>
    <button className="button" disabled={!complete}>Approve and queue send</button>
  </form>;
}
