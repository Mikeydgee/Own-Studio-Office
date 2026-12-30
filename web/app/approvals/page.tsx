import Link from 'next/link';
import { requireMember } from '../../lib/access';
import { SectionTabs } from '../daybook/SectionTabs';
import { featureVisible } from '../../lib/rollout/flags';
import { approvalCountSummary, approvalGroups, type ApprovalItem } from '../../lib/rollout/f06-approvals';
import { londonToday } from '../../lib/rollout/shared';
import { Shell } from '../shell';
import { decideApproval, issueApproval } from './actions';

export const dynamic = 'force-dynamic';

const notices: Record<string, { text: string; error?: boolean }> = {
  accepted: { text: 'Decision recorded once. Approve moves the source item out of the pending list; other decisions keep it pending.' },
  replayed: { text: 'That decision was already recorded. No second action was taken.' },
  used: { text: 'That confirmation was already used for another decision.', error: true },
  stale: { text: 'The source changed since this review. Nothing was updated. Prepare a fresh review.', error: true },
  source_unavailable: { text: 'The source item is no longer pending. Nothing was updated.', error: true },
  'source-unavailable': { text: 'The source record could not be read. Nothing was changed.', error: true },
  'source-missing': { text: 'The source record is no longer open for review. Nothing was changed.', error: true },
  'source-changed': { text: 'The source record changed since this confirmation was prepared. Review the current revision first.', error: true },
  stale_version: { text: 'A newer revision is open. Nothing was updated. Compare the current record before deciding.', error: true },
  already_queued: { text: 'This exact action is already queued once.', error: true },
  confirmation_expired: { text: 'The ten-minute review window expired. Prepare a fresh confirmation.', error: true },
  confirmation_mismatch: { text: 'This confirmation belongs to a different record, revision or action.', error: true },
  confirmation_used: { text: 'This confirmation was already used for a different decision.', error: true },
  payload_changed: { text: 'The reviewed content changed. Prepare a fresh review.', error: true },
  denied: { text: 'Only John can approve, change or delegate a decision. Staff can prepare edit, request-changes and delegate confirmations.', error: true },
  disabled: { text: 'F06 is not enabled for this user.', error: true },
  invalid: { text: 'Check the decision and confirmation details.', error: true },
  missing: { text: 'That confirmation is missing or expired. Prepare a fresh review.', error: true },
  failed: { text: 'The decision could not be recorded.', error: true }
};

type IndexRow = {
  source_key: string; kind: string; source_id: string; version: number;
  due_at: string | null; owner_only: boolean; state: string; created_at: string;
};

export default async function ApprovalsPage({ searchParams }: {
  searchParams: Promise<{ notice?: string; confirm?: string; subject?: string; version?: string; decision?: string; delegate?: string; snooze?: string }>;
}) {
  const { db, uid, owner, aal } = await requireMember();
  const params = await searchParams;
  const actor = { uid, role: owner ? 'owner' : 'staff', owner, enabled: true, aal };
  if (!featureVisible('F06', actor, process.env)) {
    return <Shell active="today" owner={owner}>
      <header className="page-heading"><div><h1>Approvals<span className="period" aria-hidden="true" /></h1>
        <p>F06 is not enabled for this user.</p></div></header>
      <SectionTabs section="today" active="approvals" owner={owner} />
    </Shell>;
  }
  const [indexResult, confirmationsResult, recordsResult, membersResult] = await Promise.all([
    db.from('studio_approval_index').select('source_key,kind,source_id,version,due_at,owner_only,state,created_at')
      .order('due_at', { ascending: true, nullsFirst: false }).order('created_at', { ascending: true }).limit(100),
    db.from('studio_approval_confirmation').select('id,subject_ref,subject_version,decision,expires_at,used_at,created_at')
      .order('created_at', { ascending: false }).limit(20),
    db.from('studio_approval_record').select('subject_ref,subject_version,decision,receipt_id,created_at')
      .order('created_at', { ascending: false }).limit(10),
    owner ? db.from('studio_members').select('user_id,role,enabled').eq('enabled', true).limit(100)
      : Promise.resolve({ data: [] as { user_id: string; role: string; enabled: boolean }[], error: null })
  ]);
  const rows = (indexResult.data ?? []) as IndexRow[];
  const items: ApprovalItem[] = rows.map((row) => ({
    id: row.source_key, kind: row.kind, subjectRef: row.source_key, version: row.version,
    dueAt: row.due_at, blocked: false, ageAt: row.created_at, informational: false
  }));
  const groups = approvalGroups(items, { today: londonToday() });
  const summary = approvalCountSummary(groups, indexResult.error ? 1 : 0);
  const members = (membersResult.data ?? []) as { user_id: string; role: string; enabled: boolean }[];
  const staffMembers = members.filter((member) => member.role === 'staff' && member.enabled);
  const confirmations = (confirmationsResult.data ?? []) as Array<Record<string, unknown>>;
  const selectedConfirmation = params.confirm ? confirmations.find((row) => row.id === params.confirm) ?? null : null;
  const records = (recordsResult.data ?? []) as Array<Record<string, unknown>>;
  const message = params.notice ? notices[params.notice] : undefined;

  return <Shell active="today" owner={owner}>
    <header className="page-heading"><div>
      <p className="eyebrow">Owner workspace</p>
      <h1>Review and approvals<span className="period">.</span></h1>
      <p>One inbox for decisions. Staff can prepare edit, request-changes and delegate confirmations; John approves every decision. A confirmation is bound to the exact reviewed revision and can be used once. Approval advances the named source item once; other decisions are notes only.</p>
    </div><span className="status">{summary.label}</span></header>
    <SectionTabs section="today" active="approvals" owner={owner} />
    {message && <p className={message.error ? 'notice' : 'security-notice'} role={message.error ? 'alert' : 'status'}>{message.text}</p>}
    {indexResult.error && <p role="alert" className="notice">Approval sources are unavailable. Apply the rollout migration and refresh.</p>}
    {!owner && <section className="panel"><p>Staff can prepare edit, request-changes and delegate confirmations here. Only John can record a decision.</p></section>}
    {owner && params.confirm && <section className="panel">
      <div className="panel-heading"><h2>Confirm decision</h2><span className="status">Single use</span></div>
      {!selectedConfirmation ? <p role="alert">That confirmation was not found. Prepare a fresh review.</p> : <>
        <p>Confirm <strong>{String(selectedConfirmation.decision)}</strong> for <strong>{String(selectedConfirmation.subject_ref)}</strong> at revision {String(selectedConfirmation.subject_version)}. Expires {new Date(String(selectedConfirmation.expires_at)).toLocaleString('en-GB', { timeZone: 'Europe/London' })}.</p>
        <p className="muted">Approve advances the named source item once; other decisions are recorded as notes only and must be actioned in their own area.</p>
        <form className="stack" action={decideApproval}>
          <input type="hidden" name="confirmation" value={String(selectedConfirmation.id)} />
          <input type="hidden" name="subject" value={String(selectedConfirmation.subject_ref)} />
          <input type="hidden" name="version" value={String(selectedConfirmation.subject_version)} />
          <input type="hidden" name="decision" value={String(selectedConfirmation.decision)} />
          <input type="hidden" name="delegate" value={params.delegate ?? ''} />
          <input type="hidden" name="snooze" value={params.snooze ?? ''} />
          <button className="button">Confirm {String(selectedConfirmation.decision)}</button>
        </form>
      </>}
    </section>}
    {groups.length === 0 && !indexResult.error && <section className="panel"><p className="empty">No review-ready items are waiting.</p></section>}
    {groups.map((group) => <section className="panel" key={group.key} aria-label={group.label}>
      <div className="panel-heading"><h2>{group.label}</h2><span className="status">{group.items.length}</span></div>
      <ul className="enquiry-list">{group.items.map((item) => {
        const row = rows.find((entry) => entry.source_key === item.subjectRef);
        return <li key={item.id}>
          <div className="enquiry-row">
            <div><small>{item.kind} · {row?.state ?? 'review'}</small><strong>{item.subjectRef}</strong></div>
            <div><small>Revision</small><strong>v{item.version}</strong></div>
            <div><small>Due</small><strong>{item.dueAt ? new Date(item.dueAt).toLocaleString('en-GB', { timeZone: 'Europe/London' }) : 'No deadline'}</strong></div>
            <div><small>Authority</small><strong>{row?.owner_only ? 'Owner only' : 'Owner decision'}</strong></div>
          </div>
          <details className="project-source"><summary>Prepare a decision for {item.subjectRef}</summary>
            <form className="stack" action={issueApproval}>
              <input type="hidden" name="subject" value={item.subjectRef} />
              <input type="hidden" name="version" value={item.version} />
              <div className="form-grid">
                <label>Decision<select name="decision" defaultValue={owner ? 'approve' : 'request_changes'}>
                  {owner && <option value="approve">Approve</option>}
                  <option value="edit">Edit</option>
                  <option value="request_changes">Request changes</option><option value="delegate">Delegate preparation</option>
                  {owner && <option value="snooze">Snooze</option>}
                </select></label>
                <label>Delegate to (staff only)<select name="delegate" defaultValue="">
                  <option value="">No delegate</option>
                  {staffMembers.map((member) => <option key={member.user_id} value={member.user_id}>{member.user_id.slice(0, 8)}</option>)}
                </select></label>
                {owner && <label>Snooze until<input name="snooze" type="datetime-local" /></label>}
              </div>
              <button className="button secondary">Prepare confirmation</button>
            </form>
          </details>
        </li>;
      })}</ul>
    </section>)}
    <section className="panel">
      <div className="panel-heading"><h2>Recent decisions</h2><span className="status">{records.length}</span></div>
      {records.length === 0 ? <p className="empty">No decision has been recorded yet.</p>
        : <ul className="enquiry-list">{records.map((row) => <li key={String(row.receipt_id)}>
          <div className="enquiry-row">
            <div><small>{String(row.decision)} · v{String(row.subject_version)}</small><strong>{String(row.subject_ref)}</strong></div>
            <div><small>Receipt</small><strong>{String(row.receipt_id).slice(0, 24)}</strong></div>
            <div><small>Recorded</small><strong>{new Date(String(row.created_at)).toLocaleString('en-GB', { timeZone: 'Europe/London' })}</strong></div>
          </div>
        </li>)}</ul>}
    </section>
    <Link className="text-link" href="/">Back to Today</Link>
  </Shell>;
}
