import { mergeFieldLabel, templateFieldReport, templatePreviewParts } from '../../lib/email-template';
import styles from './templates.module.css';

function PreviewParts({ text, values }: { text: string; values: Record<string, string> }) {
  return <>{templatePreviewParts(text, values).map((part, index) => part.missing
    ? <mark key={index} className={styles.missingToken} title={`Missing ${mergeFieldLabel(part.token ?? '')}`}>{part.text}</mark>
    : <span key={index}>{part.text}</span>)}</>;
}

/**
 * The exact recipient, subject and message. Shared by the Templates dialogs and
 * the Today "Send from a template" form so both show the same preview.
 */
export function TemplateMessagePreview({ recipient, subject, body, values, label, note }: {
  recipient: string;
  subject: string;
  body: string;
  values: Record<string, string>;
  label?: string;
  note?: string;
}) {
  const report = templateFieldReport(subject, body, values);
  const fillableMissing = report.missing.filter((key) => !report.protectedFields.includes(key));
  return <div className={styles.exactPreview}>
    <p className="eyebrow">{label ?? 'Exact message preview'}</p>
    <dl className={styles.exactRows}>
      <div><dt>To</dt><dd>{recipient.trim() || 'No recipient chosen yet'}</dd></div>
      <div><dt>Subject</dt><dd className={styles.exactSubject}><PreviewParts text={subject} values={values} /></dd></div>
    </dl>
    <p className={styles.exactLabel}>Message</p>
    <pre className={styles.exactBody}><PreviewParts text={body} values={values} /></pre>
    {fillableMissing.length > 0 && <p role="status" className={styles.missingNote}>
      Still to fill <strong>{fillableMissing.length}</strong>: {fillableMissing.map(mergeFieldLabel).join(', ')}.
      Missing fields stay as <code>{'{{field}}'}</code> placeholders until filled.
    </p>}
    {report.protectedFields.length > 0 && <p role="alert" className="notice">
      This template uses a sign-in field ({report.protectedFields.map((key) => `{{${key}}}`).join(', ')}) that the Desk
      manages. It cannot send with that field. Ask the owner to revise the template.
    </p>}
    {report.custom.length > 0 && <p className={styles.customNote}>
      Custom fields need your own wording: {report.custom.map(mergeFieldLabel).join(', ')}.
    </p>}
    {note && <p className={styles.meta}>{note}</p>}
  </div>;
}
