'use client';

import { useState } from 'react';
import { approveEmail } from '../studio-actions';

/** An email outcome: read it, edit it, then send it. */
export function EmailOutcome({ taskId, recipient, subject, body, mailStatus, canSend }: {
  taskId: string; recipient: string; subject: string; body: string;
  mailStatus: string | null; canSend: boolean;
}) {
  const [editing, setEditing] = useState(false);
  if (mailStatus) {
    return <div className="handoff-outcome-email">
      <p className="muted">Email {mailStatus === 'sent' ? 'sent' : mailStatus}</p>
      <p><strong>To</strong> {recipient || 'No recipient'}</p>
      <p><strong>Subject</strong> {subject}</p>
      <p className="handoff-outcome-text">{body}</p>
    </div>;
  }
  if (!canSend) {
    return <div className="handoff-outcome-email">
      <p className="muted">Email draft</p>
      <p><strong>To</strong> {recipient || 'No recipient yet'}</p>
      <p><strong>Subject</strong> {subject}</p>
      <p className="handoff-outcome-text">{body}</p>
    </div>;
  }
  return <div className="handoff-outcome-email">
    {!editing && <>
      <p className="muted">Email draft</p>
      <p><strong>To</strong> {recipient || 'No recipient yet'}</p>
      <p><strong>Subject</strong> {subject}</p>
      <p className="handoff-outcome-text">{body}</p>
      <div className="handoff-outcome-actions">
        <button type="button" className="button secondary" onClick={() => setEditing(true)}>Edit</button>
        <form action={approveEmail}>
          <input type="hidden" name="task" value={taskId} />
          <input type="hidden" name="recipient" value={recipient} />
          <input type="hidden" name="subject" value={subject} />
          <input type="hidden" name="body" value={body} />
          <input type="hidden" name="confirmed" value="yes" />
          <button className="button" disabled={!recipient}>Send</button>
        </form>
      </div>
    </>}
    {editing && <form action={approveEmail} className="stack">
      <input type="hidden" name="task" value={taskId} />
      <label>Recipient<input name="recipient" type="email" required maxLength={254} defaultValue={recipient} /></label>
      <label>Subject<input name="subject" required maxLength={160} defaultValue={subject} /></label>
      <label>Message<textarea name="body" required maxLength={10000} rows={7} defaultValue={body} /></label>
      <input type="hidden" name="confirmed" value="yes" />
      <div className="handoff-outcome-actions">
        <button type="button" className="quiet" onClick={() => setEditing(false)}>Cancel</button>
        <button className="button">Send</button>
      </div>
    </form>}
  </div>;
}
