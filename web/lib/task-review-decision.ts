import type { Mail, Task } from './studio.ts';

export function taskReviewDecision(
  task: Pick<Task, 'status' | 'draft_sections'>,
  mail: Pick<Mail, 'status' | 'delivery_status'> | undefined,
  waiting: boolean,
  internal: boolean
) {
  if (waiting) return { kind: 'blocked-question', title: 'Answer the blocking question',
    detail: 'The task is paused. An owner can answer it and continue with a draft.', href: '#task-question', action: 'Open question', canApprove: false };
  if (mail) {
    const needsCheck = mail.status === 'attention' || ['bounced', 'delayed', 'complained'].includes(mail.delivery_status ?? '');
    return { kind: needsCheck ? 'delivery-attention' : 'delivery', title: needsCheck ? 'Check the email outcome' : 'Client email',
      detail: needsCheck ? 'Check the provider result before attempting another send.'
        : mail.delivery_status === 'delivered' ? 'The provider reported delivery.'
          : mail.status === 'sent' ? 'Accepted by the provider; delivery not confirmed.'
            : 'Approved and queued; not confirmed as sent.',
      href: '#task-mail-history', action: 'View email status', canApprove: false };
  }
  if (task.status === 'failed') return { kind: 'failed', title: 'The draft did not finish',
    detail: 'Review the task result before restarting it or finishing the work manually.', canApprove: false };
  if (task.status !== 'review') return { kind: 'idle', title: '', detail: '', canApprove: false };
  const draft = task.draft_sections;
  if (draft?.heldForVerification || draft?.missing.length || draft?.assumptions?.length) {
    const fact = draft.missing[0] ?? draft.assumptions?.[0]?.verify;
    return { kind: 'verify', title: 'Verify before approving', detail: fact
      ? `Start with: ${fact}` : 'The proposed work contains unverified information.',
      href: '#review-evidence', action: 'Review evidence and gaps', canApprove: false };
  }
  if (internal) return { kind: 'internal', title: 'Review the internal result',
    detail: draft?.nextAction || 'The next step is for the studio, not the client.', canApprove: false };
  return { kind: 'review', title: draft?.draft ? 'Review the proposed reply' : 'Decide the next step',
    detail: draft?.nextAction || 'Read the source and result before choosing what to do next.', canApprove: true };
}
