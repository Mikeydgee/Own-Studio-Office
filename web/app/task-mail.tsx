import { approveEmail } from './studio-actions';
import { retryMail } from './mail-actions';
import { mailDeliveryLabel } from '../lib/mail-retry';
import { TemplateEmailForm } from './template-email-form';
import { taskReviewDecision } from '../lib/task-review-decision';
import { ukDate, type Mail, type Task } from '../lib/studio';
import type { EmailTemplate } from '../lib/email-template';
import type { Mailbox } from '../lib/mailboxes';

/** The task's mail history and the owner's approved send path. */
export function TaskMail({ task, mail, outbound, owner, templates, mailboxes, waiting, internal }: {
  task: Task; mail?: Mail; outbound: boolean; owner: boolean; templates: EmailTemplate[]; mailboxes: Mailbox[];
  waiting: boolean; internal: boolean;
}) {
  // Private recipient, message and delivery details come from the owner-only outbox.
  // Staff see permitted events in the separate task History panel.
  if (!owner || (internal && !mail)) return null;
  const sendMailboxes = mailboxes.filter((mailbox) => mailbox.enabled && mailbox.send_agents.includes(task.agent));
  const defaultMailbox = sendMailboxes.find((mailbox) => mailbox.id === task.mailbox_id)?.id ?? '';
  const sentFrom = mail?.mailbox_id ? mailboxes.find((mailbox) => mailbox.id === mail.mailbox_id) : null;

  if (mail) return <details className="mail" id="task-mail-history" open={mail.status === 'attention'}>
    <summary>Email {mail.status === 'attention' ? 'needs attention' : mail.status}</summary>
    <p><strong>{mail.recipient}</strong> · {mail.subject}</p>
    {sentFrom && <p className="muted">From {sentFrom.label} · {sentFrom.address}</p>}
    <p className="prose">{mail.body}</p>
    {mail.delivery_status && <p className="muted">Delivery: {mailDeliveryLabel(mail.delivery_status)}
      {mail.delivery_event_at ? ` · ${ukDate.format(new Date(mail.delivery_event_at))}` : ''}</p>}
    {mail.template_version ? <p className="muted">From an approved template, version {mail.template_version}.</p> : null}
    {mail.status === 'attention' && !waiting && <>
      <p className="muted">{mail.failure_reason ?? 'Check the sending provider before trying again.'}</p>
      {!task.context_criteria_needs_redraft && !mail.failure_reason?.startsWith('The approved draft, recipient or sender changed.') &&
        <form action={retryMail}>
          <input type="hidden" name="mail" value={mail.id} />
          <input type="hidden" name="view" value="task" />
          <input type="hidden" name="task" value={task.id} />
          <button className="button secondary">Retry send</button>
        </form>}
    </>}
  </details>;

  if (!outbound || !taskReviewDecision(task, undefined, waiting, internal).canApprove) return null;
  return <>
    <details className="mail" id="prepare-email" open={Boolean(task.draft_sections?.draft)}>
      <summary>Prepare an email</summary>
      <form action={approveEmail} className="stack">
        <input type="hidden" name="task" value={task.id} />
        <input type="hidden" name="revision" value={task.approval_revision ?? ''} />
        <label>Recipient<input name="recipient" type="email" required maxLength={254} defaultValue={task.source_email ?? ''} /></label>
        <label>Subject<input name="subject" required maxLength={160} defaultValue={task.inbound_message_id && !/^re:/i.test(task.title) ? `Re: ${task.title}`.slice(0, 160) : task.title} /></label>
        {task.inbound_message_id && <p className="muted">Sending to the original sender keeps this reply in their email thread.</p>}
        {sendMailboxes.length > 0 && <label>Send from<select name="mailbox" defaultValue={defaultMailbox}>
          {!task.mailbox_id && <option value="">Studio Desk default</option>}
          {sendMailboxes.map((mailbox) => <option key={mailbox.id} value={mailbox.id}>{mailbox.label} · {mailbox.address}</option>)}
        </select></label>}
        <label>Message<textarea name="body" required maxLength={10000} rows={7} defaultValue={task.draft_sections?.draft} placeholder="Write the exact message to send" /></label>
        <label className="checkbox"><input name="confirmed" type="checkbox" value="yes" required /> I approve this exact message and recipient.</label>
        <button className="button">Approve and queue send</button>
      </form>
    </details>
    {templates.length > 0 && <details className="mail">
      <summary>Send from a template</summary>
      <p className="muted">Fill the fields. The preview shows the exact subject and message. Only an owner can approve and queue it.</p>
      <TemplateEmailForm task={task.id} defaultRecipient={task.source_email ?? ''} templates={templates} />
    </details>}
  </>;
}
