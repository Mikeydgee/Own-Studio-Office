'use client';

import { useState } from 'react';
import { protectedField } from '../lib/template-fields';
import { mergeFieldLabel, mergeFields, renderEmail, type EmailTemplate } from '../lib/email-template';
import { queueTemplateEmail } from './templates/actions';

export function TemplateEmailForm({ task, defaultRecipient, templates }: {
  task: string; defaultRecipient: string; templates: EmailTemplate[];
}) {
  const [templateId, setTemplateId] = useState(templates[0].id);
  const [recipient, setRecipient] = useState(defaultRecipient);
  const [values, setValues] = useState<Record<string, string>>({});
  const template = templates.find((item) => item.id === templateId) ?? templates[0];
  const fields = mergeFields(template.subject, template.body);
  const readValue = (key: string) => Object.hasOwn(values, key) ? values[key] : '';
  const complete = fields.every((key) => !protectedField.test(key) && readValue(key).trim() && !readValue(key).includes('{{'));
  const setValue = (key: string, value: string) => setValues((current) => ({ ...current, [key]: value }));
  const filled = Object.fromEntries(fields.map((key) => [key, readValue(key).trim()]));

  return <form action={queueTemplateEmail} className="stack">
    <input type="hidden" name="task" value={task} />
    <input type="hidden" name="template" value={template.id} />
    <input type="hidden" name="values" value={JSON.stringify(filled)} />
    <label>Template<select value={template.id} onChange={(event) => { setTemplateId(event.target.value); setValues({}); }}>
      {templates.map((item) => <option key={item.id} value={item.id}>{item.name} · {mergeFields(item.subject, item.body).length} fields</option>)}
    </select></label>
    <label>Recipient<input name="recipient" type="email" required maxLength={254}
      value={recipient} onChange={(event) => setRecipient(event.target.value)} /></label>
    {fields.map((key) => <label key={key}>{mergeFieldLabel(key)}
      {protectedField.test(key) ? <span>Managed by authentication</span> : <input required maxLength={500} value={readValue(key)}
        onChange={(event) => setValue(key, event.target.value)} />}</label>)}
    <div className="mail">
      <p className="eyebrow">Preview</p>
      <p><strong>To</strong> {recipient || 'No recipient'}</p>
      <p><strong>Subject</strong> {renderEmail(template.subject, values)}</p>
      <pre className="prose">{renderEmail(template.body, values)}</pre>
    </div>
    <label className="checkbox"><input key={JSON.stringify([templateId, recipient, filled])} name="confirmed" type="checkbox" value="yes" required />
      I approve this exact message and recipient.</label>
    <button className="button" disabled={!complete}>Approve and queue send</button>
  </form>;
}
