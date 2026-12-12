import { Inbox, Mail, Send } from 'lucide-react';
import { team } from '../../lib/studio';
import { mailboxIds, type Mailbox } from '../../lib/mailboxes';
import type { SettingsStatus } from '../../lib/vercel-integration-settings';
import { saveMailboxSettings, sendMailboxTest, setupReceiveWebhook } from './mailbox-actions';

const notices: Record<string, { text: string; error: boolean }> = {
  saved: { text: 'Mailbox settings saved in Vercel. Deploy saved settings to activate them.', error: false },
  invalid: { text: 'Check each inbox address, receiving agent and at least one sending agent.', error: true },
  unavailable: { text: 'Vercel settings are unavailable. Connect Vercel above or try again.', error: true },
  'test-sent': { text: 'Test email sent. If the receiving webhook is active, the new task will appear in Today.', error: false },
  'test-failed': { text: 'Resend did not accept the test email. Check the sending key and the verified domain.', error: true },
  'test-unavailable': { text: 'This inbox is not configured and enabled yet.', error: true },
  'webhook-ready': { text: 'Receiving webhook saved. Deploy saved settings to activate the signing secret.', error: false },
  'webhook-no-key': { text: 'Save a Resend Full access key under Email intake before creating the receiving webhook. A send-only key cannot manage webhooks.', error: true },
  'webhook-no-url': { text: 'Set the public Studio Desk URL before creating the receiving webhook.', error: true },
  'webhook-save-failed': { text: 'Resend created the webhook, but Vercel did not save its signing secret. Try again.', error: true },
  'webhook-failed': { text: 'Resend did not create or read the receiving webhook. Check the API key permissions.', error: true }
};

export function MailboxSettings({ mailboxes, settings, notice, sendingReady, webhookReady, deskUrl }: {
  mailboxes: Mailbox[]; settings?: SettingsStatus; notice?: string;
  sendingReady: boolean; webhookReady: boolean; deskUrl?: string;
}) {
  const ready = settings?.state === 'ready';
  const copy = notice ? notices[notice] : null;
  return <section className="panel integration mailbox-panel" id="mailboxes">
    <div className="integration-head"><Inbox size={21} strokeWidth={1.6} aria-hidden />
      <span className="status" data-status={webhookReady ? 'done' : 'queued'}>{webhookReady ? 'Receiving ready' : 'Webhook needed'}</span></div>
    <h2>Mailboxes</h2>
    <p>Set the address, the one agent who receives new mail, and the agents who may send from it. These routes live in Vercel, not in GitHub. The owner still approves every send.</p>
    {copy && <p className="notice" role={copy.error ? 'alert' : 'status'}>{copy.text}</p>}

    <form action={saveMailboxSettings} className="stack mailbox-form">
      <fieldset className="mailbox-grid" disabled={!ready}>
        <legend className="sr-only">Mailbox routes</legend>
        {mailboxIds.map((id) => {
          const mailbox = mailboxes.find((item) => item.id === id);
          const purpose = id === 'enquiries' ? 'Customer enquiries' : 'Team inbox';
          const selected = mailbox?.send_agents ?? [];
          return <article className="mailbox-card" key={id}>
            <header><div><p className="eyebrow">{purpose}</p><h3>{id === 'enquiries' ? 'Enquiries' : 'Team'}</h3></div>
              <Mail size={18} strokeWidth={1.5} aria-hidden /></header>
            <p>{id === 'enquiries'
              ? 'A test address for customer messages. New mail becomes the same eDesign brief task as the Own. website form.'
              : 'A shared team address. New mail goes to the receiving agent you choose so they can delegate it or pass it to the owner.'}</p>
            <div className="form-grid">
              <label>Display name<input name={`${id}_label`} required maxLength={78} defaultValue={mailbox?.label ?? ''} placeholder="Inbox name" /></label>
              <label>Email address<input name={`${id}_address`} type="email" required maxLength={254} defaultValue={mailbox?.address ?? ''} placeholder="name@your-domain.com" autoComplete="off" spellCheck={false} /></label>
              <label>Receives mail<select name={`${id}_receive_agent`} required defaultValue={mailbox?.receive_agent ?? ''}>
                <option value="">Choose receiving agent</option>
                {Object.entries(team).map(([agent, person]) => <option key={agent} value={agent}>{person.name} · {person.role}</option>)}
              </select></label>
              <label className="checkbox"><input name={`${id}_enabled`} type="checkbox" defaultChecked={mailbox?.enabled ?? true} /> Enabled</label>
            </div>
            <fieldset className="mailbox-agents">
              <legend>Agents that can send</legend>
              {Object.entries(team).map(([agent, person]) => <label className="checkbox" key={agent}>
                <input type="checkbox" name={`${id}_send_agents`} value={agent} defaultChecked={selected.includes(agent as keyof typeof team)} />
                {person.name} · {person.role}
              </label>)}
            </fieldset>
            <p className="muted mailbox-receipt">{mailbox
              ? `Send a test to ${mailbox.address}. The test uses the Desk sender and should return as a new task.`
              : 'Save an address before sending a test.'}</p>
          </article>;
        })}
      </fieldset>
      <button className="button secondary" disabled={!ready}>Save both inboxes to Vercel</button>
    </form>

    <div className="mailbox-actions">
      {mailboxes.map((mailbox) => <form action={sendMailboxTest} key={mailbox.id}>
        <input type="hidden" name="mailbox" value={mailbox.id} />
        <button className="button secondary" disabled={!sendingReady || !mailbox.enabled}>
          <Send size={14} aria-hidden /> Send test to {mailbox.label}
        </button>
      </form>)}
      {webhookReady ? <span className="muted">Receiving webhook is saved.</span> : <form action={setupReceiveWebhook}>
        <button className="button secondary" disabled={!ready}>Create receiving webhook</button>
      </form>}
    </div>
    <p className="muted mailbox-endpoint">Resend must send <code>email.received</code> to <code>{deskUrl ? `${deskUrl.replace(/\/+$/, '')}/api/mail/inbound` : '/api/mail/inbound'}</code>. The receiving domain is already verified for Own. support. {mailboxes.length ? `${mailboxes.length} route${mailboxes.length === 1 ? '' : 's'} loaded from Vercel.` : 'No route is loaded yet.'}</p>
  </section>;
}
